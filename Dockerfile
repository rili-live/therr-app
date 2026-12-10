ARG NODE_VERSION=24.12.0
FROM node:${NODE_VERSION}-alpine AS base

# Install dependencies only when needed
FROM base AS deps
# Check https://github.com/nodejs/docker-node/tree/b4117f9333da4138b03a546ec926ef50a31506c3#nodealpine to understand why libc6-compat might be needed.
RUN apk add --no-cache libc6-compat
# Needed for bcrypt
RUN apk add --no-cache python3 make g++

RUN npm i npm@11 -g

# Create app directory
WORKDIR /app

# Install dependencies based on the preferred package manager
COPY package.json yarn.lock* package-lock.json* pnpm-lock.yaml* ./
COPY ./therr-public-library ./therr-public-library
COPY ./babel.config.json ./
COPY ./global-config.js ./
COPY ./webpack.parts.js ./
COPY ./tsconfig.base.json ./tsconfig.service.json ./tsconfig.strict.json ./
RUN \
  if [ -f yarn.lock ]; then yarn --frozen-lockfile; \
  elif [ -f package-lock.json ]; then npm ci --ignore-scripts --legacy-peer-deps; \
  elif [ -f pnpm-lock.yaml ]; then yarn global add pnpm && pnpm i --frozen-lockfile; \
  else echo "Lockfile not found." && exit 1; \
  fi
RUN npm rebuild bcrypt --build-from-source

# The library build scripts invoke this to emit declaration barrels for the
# bundled subpaths. Copied after the installs so editing it does not bust them.
COPY ./_bin/generate-declaration-barrels.js ./_bin/

# Install and build styles library
WORKDIR /app/therr-public-library/therr-styles
RUN \
  if [ -f yarn.lock ]; then yarn --frozen-lockfile; \
  elif [ -f package-lock.json ]; then npm ci --ignore-scripts --legacy-peer-deps; \
  elif [ -f pnpm-lock.yaml ]; then yarn global add pnpm && pnpm i --frozen-lockfile; \
  else echo "Lockfile not found." && exit 1; \
  fi
RUN npm run build

# Install and build JS utilities library
WORKDIR /app/therr-public-library/therr-js-utilities
RUN \
  if [ -f yarn.lock ]; then yarn --frozen-lockfile; \
  elif [ -f package-lock.json ]; then npm ci --ignore-scripts --legacy-peer-deps; \
  elif [ -f pnpm-lock.yaml ]; then yarn global add pnpm && pnpm i --frozen-lockfile; \
  else echo "Lockfile not found." && exit 1; \
  fi
RUN npm run build

# Install and build ReactJS library
WORKDIR /app/therr-public-library/therr-react
RUN \
  if [ -f yarn.lock ]; then yarn --frozen-lockfile; \
  elif [ -f package-lock.json ]; then npm ci --ignore-scripts --legacy-peer-deps; \
  elif [ -f pnpm-lock.yaml ]; then yarn global add pnpm && pnpm i --frozen-lockfile; \
  else echo "Lockfile not found." && exit 1; \
  fi
RUN npm run build

WORKDIR /app

CMD ["sh"]

# What the service containers actually run on: production dependencies only, with no
# compiler toolchain and no devDependencies. Built as its own image
# (therrapp/service-runtime) so every service shares the same node_modules layers instead
# of each one copying, exporting and pushing its own ~1 GB copy.
#
# webpack leaves every root node_modules package as a runtime `require`, so a package that
# a service imports must be in the root `dependencies`, not `devDependencies`. Each service
# Dockerfile runs check-runtime-modules.js to fail the build when one is not.
FROM base AS runtime
RUN apk add --no-cache libc6-compat

WORKDIR /app
RUN addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 nodeuser

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --legacy-peer-deps && npm cache clean --force
# Compiled in the deps stage, where the toolchain is.
COPY --from=deps /app/node_modules/bcrypt/lib/binding ./node_modules/bcrypt/lib/binding
COPY ./_bin/lib/check-runtime-modules.js ./_bin/lib/
# The server bundles already contain this. It is here for the migrations that require it by
# relative path (20250219152223_main.users.js), which knex loads from source in the live pod.
COPY --from=deps /app/therr-public-library/therr-js-utilities/lib ./therr-public-library/therr-js-utilities/lib

CMD ["sh"]

# Last, so that a plain `docker build .` still produces therrapp/service-dependencies.
FROM deps AS dependencies
