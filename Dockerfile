FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    HOST=0.0.0.0 \
    PORT=8080 \
    DB_PATH=/app/data_runtime/portal.db

WORKDIR /app

COPY index.html .nojekyll ./
COPY assets ./assets
COPY data ./data
COPY materials ./materials
COPY backend ./backend

RUN mkdir -p /app/data_runtime \
    && useradd --create-home --shell /usr/sbin/nologin appuser \
    && chown -R appuser:appuser /app

USER appuser

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8080/api/v1/health', timeout=2)" || exit 1

CMD ["python", "backend/app.py", "--host", "0.0.0.0", "--port", "8080"]
