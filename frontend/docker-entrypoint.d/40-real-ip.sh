#!/bin/sh
# Decides whose word nginx takes for the client's address ($remote_addr).
set -euf

conf=/etc/nginx/conf.d/real-ip.conf

if [ -n "${RAILWAY_ENVIRONMENT_NAME:-}" ]; then
    # Railway's edge overwrites X-Real-IP, and its own addresses are not stable
    cat > "$conf" <<CONF
set_real_ip_from 0.0.0.0/0;
set_real_ip_from ::/0;
real_ip_header X-Real-IP;
CONF
elif [ -n "${TRUSTED_PROXIES:-}" ]; then
    {
        for proxy in $TRUSTED_PROXIES; do
            echo "set_real_ip_from $proxy;"
        done
        echo "real_ip_header X-Forwarded-For;"
        echo "real_ip_recursive on;"
    } > "$conf"
else
    : > "$conf"
fi
