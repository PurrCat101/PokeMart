FROM node:22.18.0-alpine
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/notification-service/package.json apps/notification-service/package.json
RUN npm ci --omit=dev
COPY apps/notification-service apps/notification-service
WORKDIR /app/apps/notification-service
EXPOSE 4006
CMD ["npm", "run", "start"]
