FROM node:20-alpine
WORKDIR /app
COPY package.json ./
COPY server.js ./
COPY lib ./lib
COPY public ./public
RUN mkdir -p /app/data
EXPOSE 3000
ENV PORT=3000 DATA_DIR=/app/data
CMD ["npm", "start"]
