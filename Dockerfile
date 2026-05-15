FROM ubuntu:26.04

ENV DEBIAN_FRONTEND=noninteractive

# System dependencies for LinuxWright
RUN apt-get update && apt-get install -y \
    xdotool xclip wmctrl imagemagick scrot libnotify-bin \
    xvfb at-spi2-core dbus-x11 \
    curl gnupg ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Install Node.js 20
RUN curl -fsSL https://deb.nodesource.com/setup_20.x | bash - \
    && apt-get install -y nodejs \
    && rm -rf /var/lib/apt/lists/*

# Install test GUI apps (for AT-SPI2 and window management testing)
RUN apt-get update && apt-get install -y \
    xterm mousepad \
    && rm -rf /var/lib/apt/lists/*

# Enable AT-SPI2 accessibility
ENV NO_AT_BRIDGE=0

WORKDIR /app

# Install npm deps first (cache layer)
COPY package*.json ./
RUN npm install

# Copy source and build
COPY tsconfig.json ./
COPY src/ ./src/
COPY test/ ./test/
RUN npm run build

# Xvfb display
ENV DISPLAY=:99

# Default: start Xvfb + D-Bus, then run smoke tests
CMD ["bash", "-c", "Xvfb :99 -screen 0 1920x1080x24 -ac +extension GLX +render -noreset & sleep 1 && eval $(dbus-launch --sh-syntax) && npm test"]
