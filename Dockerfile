# syntax=docker/dockerfile:1
# The build stage runs on the builder's own platform: the output is plain JavaScript, so it is
# the same for every target and no step has to run under emulation.
FROM --platform=$BUILDPLATFORM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev --ignore-scripts

FROM node:24-alpine
# The MCP Registry checks this label against "name" in server.json to prove ownership.
LABEL io.modelcontextprotocol.server.name="io.github.velagridlabs/carriershield-mcp" \
      org.opencontainers.image.title="carriershield-mcp" \
      org.opencontainers.image.description="MCP server for CarrierShield: FMCSA USDOT verification, carrier search and batch risk screening." \
      org.opencontainers.image.source="https://github.com/velagridlabs/carriershield-mcp" \
      org.opencontainers.image.url="https://carriershield.velagridlabs.com" \
      org.opencontainers.image.vendor="VelaGrid Labs" \
      org.opencontainers.image.licenses="MIT"
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY LICENSE ./
USER node
ENTRYPOINT ["node", "/app/dist/index.js"]
