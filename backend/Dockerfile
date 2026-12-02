# Node 24 LTS (maintenance until April 2028), Debian bookworm pinned: node:24 alone follows the newest Debian
FROM node:24-bookworm
WORKDIR /app
COPY package*.json ./
RUN npm install
COPY . .
RUN date > /app/date.txt
RUN sed -i 's/localhost/host.docker.internal/g' /app/config.js
# mongosh only for manual checks inside the container: the mapper uses the driver (utils.dropOutputCollection)
RUN apt-get update && apt-get install -y gnupg \
 && wget -qO - https://www.mongodb.org/static/pgp/server-7.0.asc | gpg --dearmor -o /usr/share/keyrings/mongodb-server-7.0.gpg \
 && echo "deb [ arch=amd64 signed-by=/usr/share/keyrings/mongodb-server-7.0.gpg ] https://repo.mongodb.org/apt/debian bookworm/mongodb-org/7.0 main" \
      | tee /etc/apt/sources.list.d/mongodb-org-7.0.list \
 && apt-get update && apt-get install -y mongodb-mongosh \
 && rm -rf /var/lib/apt/lists/*
CMD ["node", "mapper"]