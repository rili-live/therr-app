# Build and test on the full toolchain image; ship on the slim one. See the root Dockerfile.
FROM therrapp/service-dependencies AS builder

ARG BUILD_MODE=production
ENV BUILD_MODE=$BUILD_MODE

WORKDIR /app/therr-services/push-notifications-service

# Manifests first, so a source edit does not bust the install layer.
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --omit=optional --legacy-peer-deps
COPY . .
RUN if [ "$BUILD_MODE" = "development" ]; then \
    echo "Building in $BUILD_MODE mode" \
    && npm run build:dev; \
  else \
    echo "Building in $BUILD_MODE mode" \
    && npm run build;\
  fi

# What CI runs the mocha suites in (`--target test`). Never published: it carries the
# devDependencies, sources and tests that the runner stage deliberately leaves behind.
FROM builder AS test
RUN addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 nodeuser
ENV NODE_ENV=$BUILD_MODE
USER nodeuser

# Production image
FROM therrapp/service-runtime AS runner

ARG BUILD_MODE=production
ENV BUILD_MODE=$BUILD_MODE
ENV NODE_ENV=$BUILD_MODE

WORKDIR /app/therr-services/push-notifications-service

COPY --from=builder /app/therr-services/push-notifications-service/package.json ./
# knex migrations, seeds and the knexfile: run-migrations.sh runs `npm run migrations:run`
# inside the live pod, so these ship with the server.
COPY --from=builder /app/therr-services/push-notifications-service/src/store ./src/store
COPY --from=builder /app/therr-services/push-notifications-service/build ./build

RUN node /app/_bin/lib/check-runtime-modules.js build/server.js

USER nodeuser
EXPOSE 7775
ENV PORT=7775

CMD ["node", "build/server.js"]
