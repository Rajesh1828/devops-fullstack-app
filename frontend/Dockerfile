# ---------- build stage ----------
FROM node:24-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

# ---------- runtime stage: static files served by nginx (non-root) ----------
FROM nginxinc/nginx-unprivileged:alpine
# Install the latest Alpine security fixes (the base image can be older than the fixes).
# apk needs root; switch back to the image's non-root user (101 = nginx) afterwards.
USER root
RUN apk upgrade --no-cache
USER 101
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 8080
