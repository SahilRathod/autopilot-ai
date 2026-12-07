FROM python:3.12-slim-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /srv
COPY hosted/requirements.txt hosted/requirements.txt
RUN pip install --no-cache-dir -r hosted/requirements.txt
COPY hosted/ hosted/
RUN useradd --create-home --uid 10001 autopilot
USER autopilot
ENV PYTHONUNBUFFERED=1
CMD ["sh", "-c", "exec uvicorn hosted.api:app_factory --factory --host 0.0.0.0 --port ${PORT:-8080}"]
