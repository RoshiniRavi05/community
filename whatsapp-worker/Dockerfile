FROM node:20-alpine

WORKDIR /app

# Install all dependencies first to compile TypeScript cleanly
COPY package*.json ./
RUN npm ci

COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

ENV NODE_ENV=production
ENV AUTH_DIR=/app/auth_info

RUN mkdir -p /app/auth_info
VOLUME ["/app/auth_info"]

EXPOSE 4000

CMD ["node", "dist/index.js"]
