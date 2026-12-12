# The Next.js frontend: `next build` with `output: 'export'` (next.config.ts)
# produces static files; nginx serves them and proxies /api/* to the API
# container (nginx.conf), so the browser sees one origin, as the session
# cookies require.
#
# Multi-arch (linux/amd64 + linux/arm64). On arm64 Alpine, `npm ci` installs
# the musl/arm64 builds of the native build tools, all pinned in
# package-lock.json: @next/swc-linux-arm64-musl, lightningcss-linux-arm64-musl,
# @tailwindcss/oxide-linux-arm64-musl. Build on the arm64 host itself rather
# than cross-building under QEMU emulation, which is very slow for this step.
# The build needs outbound network access (next/font downloads fonts).
FROM node:22-alpine AS build
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM nginx:1.30-alpine AS runtime
COPY --from=build /app/out /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
