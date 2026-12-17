# Container image for cardea-sync. The same image runs the server
# (the default command) and the migrations (`node dist/migrate.js`).

FROM docker.io/library/node:26-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY nest-cli.json tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM docker.io/library/node:26-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY drizzle ./drizzle
COPY public ./public
USER node
EXPOSE 3000
CMD ["node", "dist/main.js"]
