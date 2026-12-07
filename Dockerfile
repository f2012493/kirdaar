FROM python:3.11-slim

WORKDIR /app
COPY migrations ./migrations
COPY backend ./backend
COPY public ./public
COPY admin ./admin

ENV HOST=0.0.0.0
ENV PORT=8080
ENV KIRDAAR_BASE_URL=https://kirdaar-studio.netlify.app
ENV KIRDAAR_DB_PATH=/data/kirdaar.db

RUN mkdir -p /data
EXPOSE 8080

CMD ["python3", "-m", "backend.server"]
