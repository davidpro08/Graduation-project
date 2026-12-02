# EC2 배포 가이드

Ubuntu EC2 한 대에서 `compose.prod.yaml`로 네 컨테이너를 실행한다.

```
인터넷 ─ 80/443 ─ nginx ─┬─ /api/*  → backend:3000 ──┬─ Supabase (외부)
                         └─ 그 외   → frontend:5173   └─ ai-tunnel ─SSH→ 학교 서버(Qwen 8000, JEV 8001)
```

백엔드·프론트·터널 포트는 호스트에 열리지 않고 Docker 내부 네트워크로만 연결된다. 외부에는 nginx의 80/443만 열린다.

표기: 로컬 PC는 **PowerShell**, EC2는 **Ubuntu bash**로 구분한다.

## 검증 상태

| 항목 | 상태 |
| --- | --- |
| backend·frontend·ai-tunnel 이미지 빌드, 컨테이너 헬스체크 | 로컬 Docker에서 확인 (더미 Supabase 값) |
| nginx 설정 문법, `/api` 프록시, `/api/docs` 404, 프론트 200 | 로컬에서 자체서명 인증서로 확인 |
| `compose.prod.yaml` 네 서비스 동시 기동 | **미확인** (EC2에서 처음 확인) |
| 학교 서버 SSH 터널, 실제 AI 호출 | **미확인** |
| certbot 발급·갱신, HTTP→HTTPS 리다이렉트 | **미확인** |
| 실제 Supabase 키 로그인·분석 전체 흐름 | **미확인** |

## 0. 준비물

| 준비물 | 비고 |
| --- | --- |
| EC2 (Ubuntu), Elastic IP 연결 | 메모리 2GB 이상 권장. 서버에서 이미지를 빌드하므로 1GB대 인스턴스는 빌드 중 메모리 부족이 날 수 있다. 그럴 때는 스왑 2GB를 만든다(아래 1단계). |
| 도메인과 DNS 편집 권한 | A 레코드를 Elastic IP로 지정 |
| EC2 접속용 키(.pem) | EC2 생성 시 받은 키 |
| 학교 서버 접속 정보 | 호스트·SSH 포트·개인 키. 인스턴스가 바뀌면 달라진다. 현재 값은 `.agents/infra/guide.md` 최신 기록을 확인한다. |
| Supabase 공개 값 | `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` (공개 키만 쓰며 service_role은 필요 없다) |
| 코드 | 이 배포 구성이 담긴 커밋. 병합·푸시 후 `main`을 쓰는 것을 권장한다. |

## 1. AWS 설정

1. **보안 그룹 인바운드**
   | 포트 | 소스 | 용도 |
   | --- | --- | --- |
   | 22 | 내 IP만 | SSH |
   | 80 | 0.0.0.0/0 | HTTP, 인증서 발급·리다이렉트 |
   | 443 | 0.0.0.0/0 | HTTPS |

   3000·5173·18080·18081은 열지 않는다. 아웃바운드는 기본(전체 허용)이면 학교 서버 SSH, Supabase, Tavily 접속이 된다.
2. **DNS**: 도메인의 A 레코드를 Elastic IP로 지정하고 전파를 확인한다.
   ```powershell
   nslookup 도메인.example.com
   ```
3. **SSH 접속 확인** (로컬 PowerShell). 기본 사용자는 Ubuntu AMI 기준 `ubuntu`다.
   ```powershell
   ssh -i C:\경로\ec2-key.pem ubuntu@<ElasticIP>
   ```
   키 파일 권한 오류가 나면 파일 속성의 보안에서 본인 계정만 읽기 권한을 남긴다.

## 2. EC2 기본 설정 (Ubuntu bash)

```bash
sudo apt-get update && sudo apt-get -y upgrade

# 메모리 2GB 이하일 때만: 스왑 2GB
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile
sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab

# Docker 공식 apt 저장소 (https://docs.docker.com/engine/install/ubuntu/)
sudo apt-get install -y ca-certificates curl
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo ${UBUNTU_CODENAME:-$VERSION_CODENAME}) stable" | sudo tee /etc/apt/sources.list.d/docker.list
sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo usermod -aG docker ubuntu     # 적용하려면 로그아웃 후 재접속

sudo apt-get install -y git certbot
docker --version && docker compose version
```

## 3. 인증서 발급 (Ubuntu bash)

nginx는 인증서 파일이 없으면 시작하지 못한다. 80 포트가 비어 있는 지금 먼저 발급한다.

```bash
sudo mkdir -p /var/www/certbot
sudo certbot certonly --standalone -d 도메인.example.com
sudo ls /etc/letsencrypt/live/도메인.example.com   # fullchain.pem, privkey.pem 확인
```

certbot의 갱신 타이머는 `--standalone`으로 80 포트를 쓰므로 nginx가 떠 있으면 갱신이 실패한다. 갱신 때만 nginx를 잠시 멈추는 훅을 만든다. 경로 `/home/ubuntu/gratta`는 4단계에서 코드를 두는 위치다.

```bash
sudo tee /etc/letsencrypt/renewal-hooks/pre/stop-nginx.sh >/dev/null <<'EOF'
#!/bin/sh
docker compose -f /home/ubuntu/gratta/compose.prod.yaml stop nginx
EOF
sudo tee /etc/letsencrypt/renewal-hooks/post/start-nginx.sh >/dev/null <<'EOF'
#!/bin/sh
docker compose -f /home/ubuntu/gratta/compose.prod.yaml start nginx
EOF
sudo chmod +x /etc/letsencrypt/renewal-hooks/pre/stop-nginx.sh /etc/letsencrypt/renewal-hooks/post/start-nginx.sh
sudo certbot renew --dry-run   # nginx 기동 후 4단계 끝에 한 번 더 실행해 갱신 경로 확인
```

갱신 시 수 초 정도 접속이 끊긴다. 허용하는 초기 구성이다.

## 4. 코드와 설정 배치

### 4-1. 코드

```bash
git clone https://github.com/davidpro08/Graduation-project.git /home/ubuntu/gratta
cd /home/ubuntu/gratta
git checkout main        # 배포할 브랜치·커밋
git log --oneline -1     # 배포 커밋 기록
```

저장소가 비공개이면 인증이 필요하다. GitHub의 읽기 전용 deploy key 또는 토큰을 쓰고, 토큰을 문서·명령 기록에 남기지 않는다. 대안으로 로컬에서 `git archive`로 묶어 `scp`로 올려도 된다.

### 4-2. `.env` 작성

**로컬 `.env`를 그대로 복사하지 않는다.** 로컬 값은 `127.0.0.1` 터널 주소 등을 담고 있어 컨테이너에서 맞지 않는다. 서버에서 새로 만든다.

```bash
cd /home/ubuntu/gratta
cp .env.example .env
nano .env
```

최소로 채울 값:

| 변수 | 값 |
| --- | --- |
| `DOMAIN` | `도메인.example.com` |
| `SUPABASE_URL` | Supabase 프로젝트 URL |
| `SUPABASE_PUBLISHABLE_KEY` | `sb_publishable_...` 공개 키 |
| `SCHOOL_SSH_HOST` | 학교 서버 주소 |
| `SCHOOL_SSH_PORT` | 학교 서버 SSH 포트 |
| `SCHOOL_SSH_USER` | 기본 `root` |
| `TAVILY_API_KEY` | 외부 조사 기능을 쓸 때만 |
| `SCHOOL_AI_API_KEY`, `JEV_OPINIONS_API_KEY` | 학교 서버에 인증을 설정한 경우만 |

**.env.example의 다음 줄은 운영에서 지우거나 주석 처리한다.** 이 값들이 있으면 compose의 컨테이너용 기본값을 덮어쓴다.

```
SCHOOL_AI_BASE_URL=http://host.docker.internal:18080/v1   # 삭제 (기본: http://ai-tunnel:18080/v1)
JEV_CLAIMS_URL=http://127.0.0.1:18081/v1/claim-pair       # 삭제 (기본: http://ai-tunnel:18081/...)
JEV_OPINIONS_URL=                                         # 비어 있으면 JEV 의견 기능이 꺼진다. 삭제
```

compose의 기본값은 변수가 **정의되지 않았을 때만** 적용된다. `JEV_OPINIONS_URL=`처럼 빈 값으로 남겨 두면 빈 문자열이 그대로 쓰여 JEV 의견 기능이 꺼지므로, 값을 비우지 말고 줄 자체를 지운다. 학교 JEV를 쓰지 않으려는 경우에만 빈 값으로 둔다.

```bash
chmod 600 .env
```

### 4-3. 학교 서버 SSH 키 업로드

로컬 PowerShell에서 실행한다. 학교 서버 키 경로는 환경에 맞게 바꾼다.

```powershell
ssh -i C:\경로\ec2-key.pem ubuntu@<ElasticIP> "mkdir -p /home/ubuntu/gratta/secrets"
scp -i C:\경로\ec2-key.pem C:\경로\school-key.pem ubuntu@<ElasticIP>:/home/ubuntu/gratta/secrets/school-ai.pem
```

```bash
chmod 600 /home/ubuntu/gratta/secrets/school-ai.pem   # EC2에서
```

`secrets/`는 `.gitignore`와 `.dockerignore`에 있어 저장소와 이미지에 들어가지 않는다.

## 5. 기동

```bash
cd /home/ubuntu/gratta
export IMAGE_TAG=$(git rev-parse --short HEAD)    # 이미지에 커밋 SHA 태그
docker compose -f compose.prod.yaml up -d --build
docker compose -f compose.prod.yaml ps
docker compose -f compose.prod.yaml logs --tail 50 ai-tunnel backend
```

처음 빌드는 수 분 걸린다. 기동 순서는 ai-tunnel → backend(healthy) → frontend(healthy) → nginx다.

`IMAGE_TAG`는 셸을 새로 열면 사라진다. 이후 명령에서도 같은 태그를 쓰려면 다시 export하거나 `.env`에 `IMAGE_TAG=<SHA>`를 적는다.

## 6. 확인

```bash
# 서버 안에서
curl -sI https://도메인.example.com | head -1                   # 200
curl -s  https://도메인.example.com/api/health                   # {"status":"ok","service":"backend"}
curl -sI https://도메인.example.com/api/docs | head -1           # 404 (의도)
curl -sI http://도메인.example.com | head -2                     # 301 → https

# 학교 AI 터널 (backend 컨테이너에서 ai-tunnel 경유)
docker compose -f compose.prod.yaml exec backend node -e "fetch('http://ai-tunnel:18080/v1/models').then(async r=>console.log(r.status,(await r.text()).slice(0,120)))"
docker compose -f compose.prod.yaml exec backend node -e "fetch('http://ai-tunnel:18081/health').then(async r=>console.log(r.status,await r.text()))"
```

JEV의 health 경로가 `/health`가 아닐 수 있다. 실제 경로는 `scripts/school-ai/README.md`를 따른다. 외부에서 `http://<ElasticIP>:3000`, `:5173`에 접속되지 않아야 한다.

브라우저에서는 로그인 → 대화 업로드 → 분석 한 건까지 확인한다.

## 7. Supabase 로그인 설정

프론트는 `redirectTo = <접속 origin>/auth/callback`으로 로그인을 시작한다. 새 도메인이 Supabase에 등록돼 있지 않으면 로그인 후 돌아오지 못한다.

| 위치 | 변경 |
| --- | --- |
| Supabase 대시보드 → Authentication → URL Configuration | Site URL을 `https://도메인.example.com`으로 설정한다. Redirect URLs에 `https://도메인.example.com/auth/callback`을 추가한다. 로컬 개발용 `http://localhost:5173/auth/callback`은 남겨 둔다. |
| Kakao·Google·GitHub 개발자 콘솔 | 보통 **변경 불필요**. provider의 콜백 URI는 Supabase 주소(`https://<프로젝트>.supabase.co/auth/v1/callback`)이고 우리 도메인이 아니다. |

이 변경은 사용자 계정에서 직접 해야 한다. 참고로 Google은 Client Secret 불일치, GitHub는 이메일 API 403 오류가 있었다(`.agents/infra/guide.md`의 OAuth 기록). 배포와 별개이며, 해결 전까지는 카카오 로그인으로 확인한다.

## 8. 업데이트·복구

```bash
cd /home/ubuntu/gratta
git fetch && git checkout <새 커밋>
export IMAGE_TAG=$(git rev-parse --short HEAD)
docker compose -f compose.prod.yaml up -d --build
```

복구는 이전 커밋으로 체크아웃해 같은 명령을 실행한다. 이전 이미지가 서버에 남아 있으면 빌드는 캐시로 빨리 끝난다. DB 구조가 바뀐 배포는 이미지만으로 되돌릴 수 없으니, 호환성을 먼저 확인한다. 배포 전 이전 `IMAGE_TAG`를 기록해 둔다.

디스크 정리(가끔): `docker image prune -f`, `docker builder prune -f`.

## 9. 학교 AI 서버가 바뀌었을 때

```bash
nano /home/ubuntu/gratta/.env        # SCHOOL_SSH_HOST, SCHOOL_SSH_PORT 수정
# 새 인스턴스 키가 다르면 secrets/school-ai.pem도 교체
docker compose -f compose.prod.yaml up -d --force-recreate ai-tunnel
docker volume rm gratta_ai-tunnel-known-hosts   # 호스트 키가 바뀌었을 때만 (프로젝트 폴더명 기준 볼륨 이름이므로 docker volume ls로 확인)
```

학교 서버(Qwen/JEV)의 프로세스 기동·재부팅 복구는 EC2 쪽에서 해결되지 않는다. 학교 서버의 tmux 세션 `gratta-qwen`, `gratta-jev`가 살아 있어야 한다. 절차는 `.agents/AI/instance-setup.md`를 따른다.

## 10. 문제 해결

| 증상 | 확인 |
| --- | --- |
| nginx가 계속 재시작 | `docker compose -f compose.prod.yaml logs nginx`. 인증서 경로·`DOMAIN` 오타가 대부분이다. `/etc/letsencrypt/live/<DOMAIN>/`이 있는지 확인한다. |
| 프론트 빌드가 `NEXT_PUBLIC_SUPABASE_*` 때문에 실패 | `.env`의 `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`가 비어 있다. 이 값은 빌드 때 번들에 고정되므로 바꾼 뒤 `--build`로 다시 빌드한다. |
| 빌드 중 `Killed` | 메모리 부족이다. 스왑을 만들거나 인스턴스를 키운다. |
| AI 요청이 `ECONNREFUSED`/타임아웃 | `docker compose -f compose.prod.yaml logs ai-tunnel`에서 SSH 오류를 본다. 주소·포트·키, 학교 서버의 tmux 상태를 확인한다. |
| `Host key verification failed` | 학교 서버가 바뀌었다. 9단계의 known_hosts 볼륨을 삭제한다. |
| 로그인 후 돌아오지 못함 | 7단계의 Supabase Redirect URLs를 확인한다. |
| 업로드가 413 | nginx 한도는 12MB이고 백엔드 한도는 10MB다. |
| `certbot renew --dry-run` 실패 | 3단계의 훅 경로(`/home/ubuntu/gratta`)와 80 포트 점유를 확인한다. |
