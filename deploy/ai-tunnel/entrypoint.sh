#!/bin/sh
# 학교 AI 서버로 SSH 터널 두 개(Qwen/JEV)를 유지한다. 컨테이너 네트워크에만 노출한다.
set -eu
: "${SCHOOL_SSH_HOST:?SCHOOL_SSH_HOST가 필요합니다}"
: "${SCHOOL_SSH_PORT:?SCHOOL_SSH_PORT가 필요합니다}"
SCHOOL_SSH_USER="${SCHOOL_SSH_USER:-root}"
# 키 파일은 읽기 전용 마운트라 권한을 바꿀 수 없어 복사한다.
install -m 600 /run/secrets/school-ai.pem /tmp/id
export AUTOSSH_GATETIME=0
exec autossh -M 0 -N -T \
  -i /tmp/id -p "$SCHOOL_SSH_PORT" \
  -o BatchMode=yes -o ExitOnForwardFailure=yes \
  -o ServerAliveInterval=15 -o ServerAliveCountMax=3 \
  -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile=/known_hosts/known_hosts \
  -L 0.0.0.0:18080:127.0.0.1:8000 \
  -L 0.0.0.0:18081:127.0.0.1:8001 \
  "$SCHOOL_SSH_USER@$SCHOOL_SSH_HOST"
