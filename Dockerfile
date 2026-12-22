# Multi-stage Production Dockerfile for ContentForge AI Platform
FROM node:24-alpine AS frontend-builder
WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm ci --ignore-scripts
COPY frontend ./
RUN npm run build

FROM node:24-alpine AS production
WORKDIR /app

# Install Python 3 for sandboxed Python syntax & execution validation (optional if disabled)
RUN apk add --no-cache python3

# Create non-root application user
RUN addgroup -S appgroup && adduser -S appuser -G appgroup

COPY backend/package*.json ./backend/
RUN cd backend && npm ci --omit=dev --ignore-scripts

COPY backend ./backend
COPY --from=frontend-builder /app/frontend/dist ./frontend/dist

RUN chown -R appuser:appgroup /app
USER appuser

ENV NODE_ENV=production
ENV PORT=8080
ENV ENABLE_CODE_EXECUTION=false

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- http://localhost:8080/api/health/ready || exit 1

CMD ["node", "backend/server.js"]
