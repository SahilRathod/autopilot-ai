"""Opt-in loopback host for the Angular milestone; never bind to a network interface."""
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from starlette.exceptions import HTTPException
from starlette.middleware.trustedhost import TrustedHostMiddleware
from starlette.responses import JSONResponse, RedirectResponse
from starlette.staticfiles import StaticFiles

from app import platform_core, youtube_connection
from apps.api import main, youtube_routes

BUILD = Path(__file__).resolve().parents[1] / "angular" / "dist" / "ng-tailadmin" / "browser"
UI_ROUTES = {"", "dashboard", "youtube", "channels", "studio", "reports", "scheduler"}
@asynccontextmanager
async def lifespan(_app):
    platform_core.initialize()
    youtube_connection.initialize()
    yield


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
    (YOUTUBE + "/connect", youtube_routes.connect, "POST"),
    (YOUTUBE + "/disconnect", youtube_routes.disconnect, "POST"),
    (YOUTUBE + "/forget", youtube_routes.forget, "POST"),
    (BASE + "/youtube/callback", youtube_routes.callback, "GET"),
):
    app.add_api_route(path, endpoint, methods=[method],
                      status_code=201 if endpoint in {main.create_workspace, main.create_channel} else 200)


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
