FROM node:20-alpine AS build
WORKDIR /app/api
COPY api/package*.json ./
RUN npm install
COPY api/ ./
RUN npm run build

FROM node:20-alpine
WORKDIR /app/api
ENV NODE_ENV=production
COPY api/package*.json ./
RUN npm install --omit=dev
COPY --from=build /app/api/dist ./dist
COPY app/www /app/www
EXPOSE 10000
CMD ["node", "dist/main.js"]
