FROM node:22.18.0-alpine
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/notification-provider-mock/package.json apps/notification-provider-mock/package.json
RUN npm ci --omit=dev
COPY apps/notification-provider-mock apps/notification-provider-mock
WORKDIR /app/apps/notification-provider-mock
EXPOSE 4007
CMD ["npm", "run", "start"]
