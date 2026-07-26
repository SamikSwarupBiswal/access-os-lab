FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
COPY packages/protocol/package.json packages/protocol/package.json
COPY services/server/package.json services/server/package.json
RUN npm ci
COPY packages/protocol packages/protocol
COPY services/server services/server
RUN npm run build -w @access-os/protocol && npm run build -w @access-os/server

FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/package*.json ./
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/packages/protocol packages/protocol
COPY --from=build /app/services/server services/server
USER node
EXPOSE 8080
CMD ["node", "services/server/dist/index.js"]
