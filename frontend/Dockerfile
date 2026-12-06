# syntax=docker/dockerfile:1

# Shared dependency layer for dev and production builds.
FROM docker.io/library/node:22-alpine AS deps
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

# Development stage: compose bind-mounts the source and a node_modules volume.
FROM deps AS dev
COPY . .
EXPOSE 5173
CMD ["npm", "run", "dev", "--", "--host", "0.0.0.0"]

# Static production build.
FROM deps AS build
COPY . .
ARG VITE_API_BASE_URL=http://localhost:8080
ARG VITE_SATELLITE_TILES_URL=https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}
ENV VITE_API_BASE_URL=$VITE_API_BASE_URL
ENV VITE_SATELLITE_TILES_URL=$VITE_SATELLITE_TILES_URL
RUN npm run build

FROM docker.io/library/nginx:1.27-alpine AS production
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
