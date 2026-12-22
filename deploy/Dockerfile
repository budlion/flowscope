FROM python:3.13-slim
# Only the opt-in APNs transport requires HTTP/2 curl and a certificate.
ARG RELAYCOMB_PUSH=0
RUN if [ "$RELAYCOMB_PUSH" = 1 ]; then apt-get update && apt-get install -y --no-install-recommends curl ca-certificates && rm -rf /var/lib/apt/lists/*; fi
WORKDIR /app
ENV RELAYCOMB_CONFIG_DIR=/data
COPY src/ /app/
USER 10001:10001
ENTRYPOINT ["python3", "-I", "-B", "/app/fs_server.py"]
CMD ["serve"]
