"""Opt-in loopback host for the Angular milestone; never bind to a network interface."""
from contextlib import asynccontextmanager
import logging
import sqlite3
from pathlib import Path

import anyio
from fastapi import FastAPI, Request
from starlette.exceptions import HTTPException
from starlette.middleware.trustedhost import TrustedHostMiddleware
from starlette.responses import JSONResponse, RedirectResponse
from starlette.staticfiles import StaticFiles

from app import platform_core, youtube_connection, youtube_insights
from apps.api import angular_timeline, main, scheduler_private_routes, scheduler_routes, studio_script_routes, youtube_routes


def begin_read_only(w, c, upgrading):
    return youtube_connection.begin(w, c, analytics=upgrading, read_only=True,
                                    combined_connect=not upgrading)


def connect(request: Request, w: int, c: int, body: youtube_routes.ExplicitRequest):
    return youtube_routes.checked(request, begin_read_only, w, c, False)


def authorize_analytics(request: Request, w: int, c: int, body: youtube_routes.ExplicitRequest):
    return youtube_routes.checked(request, begin_read_only, w, c, True)


def editorial_growth(request: Request, w: int, c: int):
    return youtube_routes.checked(request, youtube_insights.editorial_growth, w, c)


BUILD = Path(__file__).resolve().parents[1] / "angular" / "dist" / "ng-tailadmin" / "browser"
logger = logging.getLogger(__name__)
UI_ROUTES = {"", "dashboard", "youtube", "channels", "studio", "reports", "scheduler"}


@asynccontextmanager
async def lifespan(_app):
    platform_core.initialize()
    youtube_connection.initialize()

    async def resume_timeline():
        while True:
            try:
                await anyio.to_thread.run_sync(angular_timeline.resume_one)
            except sqlite3.OperationalError as exc:
                # Extended SQLite codes retain their primary result in the low byte.
                if getattr(exc, "sqlite_errorcode", 0) & 0xff not in (sqlite3.SQLITE_BUSY, sqlite3.SQLITE_LOCKED):
                    raise
                logger.warning("Studio queue database busy; retrying after a delay")
                await anyio.sleep(4)
            else:
                await anyio.sleep(2)

    async with anyio.create_task_group() as group:
        group.start_soon(resume_timeline)
        try:
            yield
        finally:
            group.cancel_scope.cancel()


app = FastAPI(title="Autopilot Angular preview", docs_url=None, redoc_url=None,
              openapi_url=None, lifespan=lifespan)
BASE = "/api/v1"
YOUTUBE = BASE + "/workspaces/{w}/channels/{c}/youtube"
for path, endpoint, method in (
    (BASE + "/workspaces", main.workspaces, "GET"),
    (BASE + "/workspaces", main.create_workspace, "POST"),
    (BASE + "/workspaces/{workspace_id}/channels", main.channels, "GET"),
    (BASE + "/workspaces/{workspace_id}/channels", main.create_channel, "POST"),
    (YOUTUBE, youtube_routes.status, "GET"),
    (YOUTUBE + "/insights", youtube_routes.channel_insights, "GET"),
    (YOUTUBE + "/insights/discover", youtube_routes.discover_videos, "GET"),
    (YOUTUBE + "/insights/report", youtube_routes.analytics_report, "GET"),
    (YOUTUBE + "/insights/editorial-growth", editorial_growth, "GET"),
    (YOUTUBE + "/authorize-analytics", authorize_analytics, "POST"),
    (YOUTUBE + "/connect", connect, "POST"),
    (YOUTUBE + "/disconnect", youtube_routes.disconnect, "POST"),
    (YOUTUBE + "/forget", youtube_routes.forget, "POST"),
    (BASE + "/youtube/callback", youtube_routes.callback, "GET"),
):
    app.add_api_route(path, endpoint, methods=[method],
                      status_code=201 if endpoint in {main.create_workspace, main.create_channel} else 200)


app.include_router(angular_timeline.router)
app.include_router(scheduler_routes.router)
app.include_router(scheduler_private_routes.router)  # disabled by default; no worker starts here
app.include_router(studio_script_routes.router)


class AngularFiles(StaticFiles):
    async def get_response(self, path, scope):
        if path.rstrip("/") in UI_ROUTES or path == ".":
            return await super().get_response("index.html", scope)
        return await super().get_response(path, scope)


@app.middleware("http")
async def limit_preview(request: Request, call_next):
    path, method = request.url.path, request.method
    if path.startswith("/api/") and method == "POST":
        origin = request.headers.get("origin")
        if ((origin and origin != f"{request.url.scheme}://{request.url.netloc}")
                or request.headers.get("sec-fetch-site") in {"cross-site", "same-site"}):
            return JSONResponse({"detail": "Use the local preview to make changes."}, 403)
        if request.headers.get("content-type", "").split(";")[0].lower() != "application/json":
            return JSONResponse({"detail": "Use a JSON request."}, 415)
    response = await call_next(request)
    if path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    return response


app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost"])


@app.get("/")
async def home():
    return RedirectResponse("/angular/")


if BUILD.is_dir():
    app.mount("/angular", AngularFiles(directory=BUILD, html=True), name="angular")
else:
    @app.get("/angular/")
    async def missing_build():
        raise HTTPException(503, "Build apps/angular before starting the preview.")
