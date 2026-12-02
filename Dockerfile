# 운영 이미지. 개발용은 Dockerfile.dev를 사용한다.
# 빌드: docker build --target backend|frontend ...  (compose.prod.yaml 참조)
FROM node:24-bookworm-slim AS base
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN npm install --global pnpm@10.15.0
WORKDIR /workspace

# 의존성 단계: 매니페스트만 복사해 소스 변경 시 설치 캐시를 재사용한다.
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/frontend/package.json ./apps/frontend/package.json
COPY apps/backend/package.json ./apps/backend/package.json
RUN pnpm install --frozen-lockfile

# ---------- 백엔드 ----------
FROM deps AS backend-build
COPY apps/backend ./apps/backend
RUN pnpm --filter @gratta/backend build \
 && pnpm --filter @gratta/backend deploy --prod --legacy /out

FROM node:24-bookworm-slim AS backend
ENV NODE_ENV=production PORT=3000
WORKDIR /app
COPY --from=backend-build --chown=node:node /out/node_modules ./node_modules
COPY --from=backend-build --chown=node:node /workspace/apps/backend/dist ./dist
COPY --from=backend-build --chown=node:node /workspace/apps/backend/package.json ./package.json
USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s --start-period=30s --retries=6 \
  CMD node -e "fetch('http://localhost:3000/api/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"
CMD ["node", "dist/main.js"]

# ---------- 프론트엔드 ----------
# NEXT_PUBLIC_* 와 rewrites 대상은 빌드 시점에 번들에 고정된다.
FROM deps AS frontend-build
ARG NEXT_PUBLIC_SUPABASE_URL
ARG NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
ARG API_PROXY_TARGET=http://backend:3000
ENV NEXT_PUBLIC_SUPABASE_URL=$NEXT_PUBLIC_SUPABASE_URL \
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=$NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY \
    API_PROXY_TARGET=$API_PROXY_TARGET \
    NEXT_TELEMETRY_DISABLED=1
COPY apps/frontend ./apps/frontend
COPY design ./design
RUN test -n "$NEXT_PUBLIC_SUPABASE_URL" && test -n "$NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY" \
 && pnpm --filter @gratta/frontend build

FROM node:24-bookworm-slim AS frontend
ENV NODE_ENV=production PORT=5173 HOSTNAME=0.0.0.0 NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY --from=frontend-build --chown=node:node /workspace/apps/frontend/.next/standalone ./
COPY --from=frontend-build --chown=node:node /workspace/apps/frontend/.next/static ./apps/frontend/.next/static
COPY --from=frontend-build --chown=node:node /workspace/apps/frontend/public ./apps/frontend/public
USER node
EXPOSE 5173
HEALTHCHECK --interval=10s --timeout=3s --start-period=30s --retries=6 \
  CMD node -e "fetch('http://localhost:5173').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"
CMD ["node", "apps/frontend/server.js"]
