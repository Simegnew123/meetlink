# MeetLink — production image. Install only runtime dependencies,
# no dev tooling, no certs needed (HTTPS is terminated at the host's edge).

FROM node:20-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev

FROM node:20-slim
ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY server.js ./
COPY src ./src
EXPOSE 3000
CMD ["node", "server.js"]
