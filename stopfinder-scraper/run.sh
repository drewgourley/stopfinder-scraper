#!/usr/bin/with-contenv bashio
bashio::log.info "Starting Stopfinder Location Scraper"

export SUPERVISOR_URI="http://supervisor/core"
export STOPFINDER_BASEURL=$(bashio::config 'stopfinder_baseurl')
export STOPFINDER_USERNAME=$(bashio::config 'stopfinder_username')
export STOPFINDER_PASSWORD=$(bashio::config 'stopfinder_password')
export DEFAULT_LAT=$(bashio::config 'default_lat')
export DEFAULT_LON=$(bashio::config 'default_lon')
export SCHEDULE=$(bashio::config 'schedule')
export BUFFER_MINUTES=$(bashio::config 'buffer_minutes')

npm run start
