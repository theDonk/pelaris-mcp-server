FROM node:24.24.0-slim AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig.json ./
ARG CACHEBUST=1
COPY src ./src
RUN npm run build

FROM node:24.24.0-slim
WORKDIR /app
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/node_modules ./node_modules
COPY package*.json ./
COPY public ./public
ENV NODE_ENV=production
EXPOSE 8080
CMD ["node", "dist/index.js"]
