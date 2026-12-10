ARG HUB_MIRROR=docker.io
FROM ${HUB_MIRROR}/library/python:3.12-slim
ARG SERVICE
ENV PYTHONUNBUFFERED=1 PYTHONPATH=/app/common SERVICE_NAME=${SERVICE}
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY common/ /app/common/
COPY ${SERVICE}/main.py /app/main.py
RUN useradd -u 10001 -m shopiq && mkdir -p /var/log/shopiq && chown shopiq /var/log/shopiq
USER shopiq
EXPOSE 8000
HEALTHCHECK --interval=10s --timeout=3s --retries=3 CMD python -c "import urllib.request;urllib.request.urlopen('http://127.0.0.1:8000/metrics',timeout=2)"
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000", "--no-access-log"]
