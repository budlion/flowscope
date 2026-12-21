FROM python:3.13-slim
WORKDIR /app
ENV FLOWSCOPE_CONFIG_DIR=/data
COPY src/ /app/
USER 10001:10001
ENTRYPOINT ["python3", "-I", "-B", "/app/fs_server.py"]
CMD ["serve"]
