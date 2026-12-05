# Production frontend image. Build from the repository root:
#   docker build -f frontend/Dockerfile -t f1trackbuilder-frontend .
FROM docker.io/library/node:22-alpine AS build
WORKDIR /app

COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci

COPY frontend/ ./
ARG VITE_API_BASE_URL=http://localhost:8080
ARG VITE_SATELLITE_TILES_URL=https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}
ENV VITE_API_BASE_URL=$VITE_API_BASE_URL
ENV VITE_SATELLITE_TILES_URL=$VITE_SATELLITE_TILES_URL
RUN npm run build

FROM docker.io/library/nginx:1.27-alpine
COPY frontend/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
