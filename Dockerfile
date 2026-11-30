FROM python:3.11-slim
WORKDIR /app
COPY . /app
EXPOSE 8090
ENV PORT=8090
CMD ["python", "portal_server.py"]
