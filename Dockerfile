# --- Base Stage ---
FROM node:18-alpine AS base
WORKDIR /app
COPY package*.json ./

# --- Dependencies Stage ---
FROM base AS dependencies
RUN npm ci --only=production

# --- Release Stage ---
FROM node:18-alpine AS release
WORKDIR /app
COPY --from=dependencies /app/node_modules ./node_modules
COPY . .

EXPOSE 3000
ENV NODE_ENV=production

# Start the server
CMD ["node", "server.js"]
