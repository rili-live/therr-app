# Build on the full toolchain image; ship on the slim one. See the root Dockerfile.
# Both front ends ship in this one image. Their Jest suites run in the test_clients CI
# job, not from an image, so there is no `test` stage here.
FROM therrapp/service-dependencies AS builder

ARG BUILD_MODE=production
ENV BUILD_MODE=$BUILD_MODE

# Manifests first, so a source edit does not bust the install layers.
WORKDIR /app/therr-client-web-dashboard
COPY ./therr-client-web-dashboard/package.json ./therr-client-web-dashboard/package-lock.json ./
RUN npm ci --ignore-scripts --omit=optional --legacy-peer-deps
WORKDIR /app/therr-client-web
COPY ./therr-client-web/package.json ./therr-client-web/package-lock.json ./
RUN npm ci --ignore-scripts --omit=optional --legacy-peer-deps

COPY ./therr-client-web-dashboard /app/therr-client-web-dashboard
COPY ./therr-client-web /app/therr-client-web

RUN if [ "$BUILD_MODE" = "development" ]; then \
    echo "Building in $BUILD_MODE mode" \
    && npm run build:dev; \
  else \
    echo "Building in $BUILD_MODE mode" \
    && npm run build;\
  fi

WORKDIR /app/therr-client-web-dashboard
RUN if [ "$BUILD_MODE" = "development" ]; then \
    echo "Building in $BUILD_MODE mode" \
    && npm run build:dev; \
  else \
    echo "Building in $BUILD_MODE mode" \
    && npm run build;\
  fi

# Production image
FROM therrapp/service-runtime AS runner

ARG BUILD_MODE=production
ENV BUILD_MODE=$BUILD_MODE
ENV NODE_ENV=$BUILD_MODE

# `src` ships as well as `build`: webpack compiles `__dirname` to the relative "src", so
# the servers read their handlebars views, fonts and assets from there at runtime. It must
# come from the builder, because the build rewrites the hashed asset names into the views.
COPY --from=builder /app/therr-client-web/package.json ./therr-client-web/
COPY --from=builder /app/therr-client-web/src ./therr-client-web/src
COPY --from=builder /app/therr-client-web/build ./therr-client-web/build
COPY --from=builder /app/therr-client-web-dashboard/package.json ./therr-client-web-dashboard/
COPY --from=builder /app/therr-client-web-dashboard/src ./therr-client-web-dashboard/src
COPY --from=builder /app/therr-client-web-dashboard/build ./therr-client-web-dashboard/build

WORKDIR /app/therr-client-web
COPY ./_bin/start-frontend-services.sh .

RUN node /app/_bin/lib/check-runtime-modules.js build/server-client.js ../therr-client-web-dashboard/build/server-client.js

USER nodeuser
EXPOSE 7070 7071
ENV PORT=7770
ENV PORT_DASHBOARD=7771

# Run both servers simultaneously
# https://stackoverflow.com/questions/46496743/what-is-the-proper-way-to-start-multiple-local-node-js-servers
CMD ["sh", "./start-frontend-services.sh"]
