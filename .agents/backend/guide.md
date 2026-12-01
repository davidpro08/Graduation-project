# 백엔드 지침

## 모순 원문 분석 기본값 복원 · 2026-11-30

`AnalysesService`는 모순 분석에서 `CONTRADICTION_PIPELINE`을 선택한다. 기본 `direct`는 일반 대화 전용 메시지를 제외하고 기존 AnalysisRunner/DetailAi를 사용한다. `claims`는 ClaimPipeline 비교 검증용 경로다. 순수 필터는 claim-content.ts에 분리했다. 명제 경로에도 추출 전·캐시 재조회 후 같은 필터를 적용한다. 일정은 변경하지 않는다. 원문 분석 진행은 원래 구간 단위이며 부분 실패/재시도 계약을 유지한다. 백엔드 163개·빌드/lint 통과. 실제 모델 합성 비교는 AI/claims-plan.md를 따른다.

## 명제 기반 모순 경로 · 2026-11-07

AnalysesService의 contradiction을 ClaimPipeline으로 분리하고 ClaimExtractor/ClaimStore/ClaimJudge 인터페이스와 Qwen/Supabase/JEV 어댑터를 DI로 연결했다. 일정은 기존 AnalysisRunner를 사용한다. [구현·검증·한계](../AI/claims-plan.md)를 따른다.

## 요약 문서와200명 예산 · 2026-11-03

`persona.policy.ts`가 전체200/상세20 한도를 공유하고 DB sample도200개로 제한한다. `debate.document.ts`는 대화 구간의 제한적 복구·누락 기록, `debate.context.ts`는 의견 입력 허용 필드 추출을 담당한다. 기존 인터페이스·DI·Qwen/JEV/Supabase Adapter 패턴을 재사용하며 새 의존성은 없다. 원문을 의견 입력에서 제외하는 방어를 서비스와 양쪽 어댑터에 적용했다. 백엔드102개 테스트·build·lint와 실제20+180명 실패0 실험을 통과했다. 재시작 자동 복구와 영구 저장 전체 UI 검증은 남아 있다. [현재 계약](../AI/persona-debates.md#현재-구성--2026-11-03)을 따른다.

## 페르소나 조회 시간 초과 · 2026-11-03

facets의57014/8초 초과를 필터 전용 비공개 정규화 캐시로 해결했다. 기존 RPC·SDK·어댑터·사용자 JWT·응답 형식은 유지한다. 시간 제한을 늘리거나 관리자 키를 추가하지 않는다. 실제 로그인 화면의 선택지·인원 미리보기 복구를 확인했다. 원본 변경 후 cache refresh 운영 절차는 [DB 기록](../database/schema.md#페르소나-선택지-시간-초과-해결--2026-11-03)을 따른다.

## 모순·일정 복구 · 2026-11-02

AnalysesService는 인증·DB·수명 주기를 조정하고 AnalysisRunner가 구간별 재시도·재분할·partial 결과를 관리한다. 세션/텍스트 분할과 일정 추정은 순수 함수로 분리했다. 기존 DetailAi/AnalysisRepo 인터페이스·Qwen/Supabase Adapter·DI를 유지하고 새 런타임 패키지는 없다. [최신 계약](../AI/analysis-flow.md#후보-표현대화-흐름오류-복구--2026-11-02)을 우선한다. 백엔드 재시작 후 자동 이어받기는 아직 없다.

## 페르소나 논쟁 · 2026-11-02

Qwen/JEV-CPU 실제 서버를 설치·연결해 운영 어댑터로 검증했다. 확률 선택지 모델은 기존 Opinion 계약에 선택적 scoreKind/optionProbabilities를 추가해 생성형 신뢰도와 구분한다. 자세한 [GPU/CPU 실험 기록](../AI/gpu-experiments.md)을 따른다. `check:persona-pipeline`은 합성 대화·실제 합성 페르소나·실제 모델과 운영 서비스를 사용하되 저장소만 메모리로 대체한다.

`debates`는 논쟁 요약·문서·응답·작업을 조정하고 통계는 순수 함수, Qwen/JEV·Supabase는 인터페이스와 DI 기반 어댑터다. `personas` 모듈은 필터 선택지·수·페이지 목록·최대200명 표본 조회만 담당하며 `PersonaSource`를 논쟁 모듈과 공유한다. 모든 DB 접근은 기존 공개 키·사용자 JWT를 쓰며 페르소나 전용 관리자 키는 필요 없다. `ConversationsService.find`와 DB RPC의 명시적 소유권 확인을 함께 적용했다. DB 조회 API는 학교 모델 없이 호출할 수 있다. 기존 분석 모듈은 유지한다. [API](api.md)·[학교 연결·실행 한계](../AI/persona-debates.md)를 따른다. 새 런타임 패키지는 없다.

## 최신 분석 연결 · 2026-10-03

2026-11-02 모순·일정은 대화 endDate 기준 최근 한 달만 DB 날짜 필터로 조회한다. 날짜 계산은 순수 함수로 분리하고 기존 저장소·AI Adapter/DI를 유지한다. 완료 metadata.inputRange로 실제 기간·text 수를 기록한다. [최신 기간 계약](../AI/analysis-flow.md#최근-한-달-분석--2026-11-02)이 아래 전체 대화 처리 기록보다 우선한다.

`AnalysesModule`의 공개 API·작업 실행·결과 저장과 `QwenHttp`를 구현했다. [실제 계약·제한·검증](../AI/analysis-flow.md)을 우선한다. 분석 오케스트레이션, 외부 모델 Adapter, RLS 저장소 Adapter를 분리하고 인터페이스·DI로 연결했다. AuthGuard·사용자 토큰 접근을 재사용한다. 기존 대화 파일은 이동하지 않았다.

## 사전 판단 경계

TypeSafe JEV SDK와 백엔드 사전 판단을 제거했다. 학교 Qwen HTTP 연결은 유지하며 jev-cpu 자체 서버는 아직 연결되지 않았다. [AI 계약](../AI/api.md)을 따른다.

## 대화 업로드·통계 구현 · 2026-10-03

`conversations` 기능 모듈을 추가했다. 컨트롤러는 multipart·DTO·날짜 검증, 서비스는 파싱·원본/DB 저장·재시도·삭제 흐름, KakaoParser는 파일 해석, ConversationRepository·OriginalFiles 인터페이스와 Supabase 구현은 외부 접근을 담당한다. 어댑터·의존성 주입으로 DB/Storage를 화면·HTTP·파서에서 분리했다. 별도 큐·워커·AI 호출은 추가하지 않았다.

원본 파일은 Storage API로 처리하고 DB import는 단일 트랜잭션 RPC를 사용한다. 통계도 요청자 RLS를 유지한 SQL RPC에서 전체 데이터를 집계한다. 본문·파일명·외부 상세 오류를 로그로 남기지 않는다. 비정상 외부 예외는 503으로 변환하며 입력·인증·권한 오류는 해당 HTTP 상태를 유지한다. 업로드 실패·응답 유실·부분 삭제·중복 ID 처리는 [API 계약](api.md#대화-api-실제-계약--2026-10-03)을 따른다.

파일 타입용 `@types/multer` 2.3.0을 개발 의존성으로 추가하고 tsconfig types에 등록했다. 기존 Nest FileInterceptor를 사용하며 별도 런타임 업로드 라이브러리는 추가하지 않았다. 백엔드 타입·lint·빌드·Node 테스트 20개를 통과했다. 새 10개 검증은 PC/모바일·인코딩·날짜/시간·400명·multipart·소유권·중복 요청·DB 실패·원본 삭제 실패를 포함한다. DB 통계/RLS/연쇄 삭제는 별도 실제 DB 롤백 SQL로 검증했다.

## 공식 문서 우선 조회

- [NestJS 공식 문서](https://docs.nestjs.com/): 모듈·DI, 컨트롤러·DTO, OpenAPI/Swagger, 테스트·설정을 확인한다.
- 백엔드 기술을 조사할 때 위 공식 문서에서 해당 주제를 먼저 읽고 package.json·잠금 파일의 설치 버전과 호환되는지 확인한다.
- 공식 문서가 부족하면 Context7로 공식 문서 내용을 보완하고, 이후 NestJS 공식 저장소의 이슈·릴리스를 확인한다. 다른 라이브러리 자체 기능은 해당 라이브러리의 공식 문서로 확인한다.

## 기술과 책임

NestJS·TypeScript·Swagger를 사용하는 서버로 구성한다. 소스는 `apps/backend`에 있으며 상태 확인 API·Swagger와 개발 환경을 구현했다.

| 패키지 | 구분 | 상태 | 버전 범위 |
| --- | --- | --- | --- |
| `@nestjs/common` | 런타임 | 설치됨 | `12.1.1` |
| `@nestjs/core` | 런타임 | 설치됨 | `12.1.1` |
| `@nestjs/platform-express` | 런타임 | 설치됨 | `12.1.1` |
| `@nestjs/swagger` | 런타임 | 설치됨 | `12.0.2` |
| `class-transformer` | 런타임 | 설치됨 | `^0.5.1` |
| `class-validator` | 런타임 | 설치됨 | `^0.15.1` |
| `reflect-metadata` | 런타임 | 설치됨 | `^0.2.2` |
| `rxjs` | 런타임 | 설치됨 | `^7.8.2` |
| `@supabase/supabase-js` | 런타임·Auth 검증·사용자 RLS 접근 | 설치됨 | `2.117.2` |
| `@eslint/js` | 개발·검증 | 설치됨 | `^10.0.1` |
| `@nestjs/cli` | 개발·검증 | 설치됨 | `12.0.8` |
| `@nestjs/testing` | 개발·검증 | 설치됨 | `12.1.1` |
| `@types/node` | 개발·검증 | 설치됨 | `^24.19.0` |
| `eslint` | 개발·검증 | 설치됨 | `^10.11.0` |
| `globals` | 개발·검증 | 설치됨 | `^17.12.0` |
| `supertest` | 개발·검증 | 설치됨 | `^7.3.0` |
| `typescript` | 개발·검증 | 설치됨 | `^5.9.3` |
| `typescript-eslint` | 개발·검증 | 설치됨 | `^8.71.0` |

실제 해석 버전은 루트 `pnpm-lock.yaml`을 기준으로 한다. Supabase SDK는 2.117.2로 정확히 고정 설치했다.

## 사용자·인증 구현 · 2026-10-01

`auth`는 Bearer 검증 Guard·현재 사용자 컨텍스트, `users`는 내 정보 유스케이스·DTO·프로필 저장소, `supabase`는 설정 검증·사용자별 SDK 클라이언트를 담당한다. `ProfileRepository` 인터페이스와 `SupabaseProfileRepo` 어댑터를 DI로 연결했다. AuthService는 `getUser(token)`으로 검증하고 사용자 요청에 서버 비밀 키를 사용하지 않는다. DB 클라이언트마다 요청자의 Authorization을 지정하며 세션 저장·자동 갱신·URL 세션 감지를 비활성화한다.

호스트 진입점은 저장소 루트 `.env`를 읽는다. 기존 프로세스 환경변수가 우선한다. `SUPABASE_URL`과 `SUPABASE_PUBLISHABLE_KEY`가 필수이며 후자는 `sb_publishable_` 키만 허용한다. 실제 값은 Git 제외 `.env`에만 둔다. 테스트는 Supabase provider를 대체하여 자격 증명 없이 실행한다.

검증: 타입·lint·빌드·Node 통합 테스트 10개 통과. 테스트는 API 정상 응답, 입력 검증, 인증 오류·외부 장애, 사용자 토큰 분리와 Swagger 계약을 확인한다. 실제 서버에서 health 200, 토큰 누락 401, 실제 Supabase에 잘못된 토큰을 전달한 401, OpenAPI 사용자 경로를 확인했다. 유효한 OAuth 세션을 통한 전체 로그인 검증은 미실행이다.

검증 도구는 ESLint·typescript-eslint, Node 내장 테스트 러너·@nestjs/testing·supertest를 사용한다. AI HTTP 클라이언트는 미선정이다.

## 컨벤션

- 기능별 모듈로 구성한다. 컨트롤러는 HTTP 입출력, 서비스는 유스케이스, DTO는 입력·출력 계약과 검증을 담당한다.
- DB·Storage·AI 접근은 주입 가능한 경계로 분리한다. 외부 시스템을 컨트롤러에서 직접 호출하지 않는다.
- AI 연결에는 어댑터 패턴을 적용한다. 모의 구현과 실제 HTTP 구현이 같은 분석 계약을 따른다.
- 클래스·DTO는 PascalCase, 함수·변수는 camelCase로 명명한다. 계층을 늘리는 것 자체를 목표로 삼지 않는다.
- 검증 가능한 사용자 ID는 인증 결과에서 가져온다. 요청 본문의 사용자 ID를 권한 판단에 사용하지 않는다.
- 파일 형식·크기, 필수 값, 날짜·ID를 검증한다. 허용 크기 등 미정 값은 구현 시 정하고 API 문서에 기록한다.
- Swagger에는 인증·요청·응답·오류·상태를 반영한다. 공개 여부는 배포 설정에서 명시하고 문서 초안과 실제 스펙을 대조한다.

## 시스템 연결

| 상대 시스템 | 연결과 책임 |
| --- | --- |
| React / Nginx | `/api` HTTP 서비스 계약; 상태·결과 반환 |
| Supabase Auth | 사용자 토큰 검증과 사용자 식별 |
| Supabase DB·Storage | 사용자별 대화·메시지·작업·결과·일정·비공개 원본 관리 |
| AI 서버 | HTTP 요청, JSON 검증, 결과 저장; AI에 DB 관리 권한 전달 금지 |

사용자 요청의 DB 접근은 사용자 토큰 컨텍스트와 RLS를 사용하고 서버에서도 소유권을 확인한다. 내부 처리에 별도 서버 권한이 필요하면 신뢰된 작업의 소유자를 기준으로 제한하고 RLS 우회 위험을 점검한다.

## 분석·오류 처리

- 생성 요청은 작업을 저장하고 ID를 반환한다. 긴 AI 응답을 브라우저 요청 종료까지 기다리게 하지 않는다.
- 작업 상태는 `pending`, `processing`, `completed`, `failed`다. 초기에는 별도 큐·워커 컨테이너 없이 백엔드 내 실행을 관리하며 SQS는 보류한다.
- AI 타임아웃·연결 실패·스키마 불일치를 실패 상태와 오류 코드로 기록한다. 잘못된 결과는 완료로 저장하지 않는다.
- 백엔드 재시작으로 중단된 작업은 시작 시 실패로 정리한다. 사용자는 새 작업으로 재요청할 수 있다. 자동 재처리·정확히 한 번 실행을 보장한다고 문서화하지 않는다.
- 상태 확인에는 작업 소유권을 적용한다. 내부 오류·개인 본문·비밀 값을 응답과 로그에 노출하지 않는다.
- API 오류는 적합한 HTTP 상태와 코드·메시지를 사용한다. 상세 오류 형식과 시간 제한은 구현 시 [api.md](api.md)에 확정한다.

## 테스트 기준

| 수준 | 핵심 대상 |
| --- | --- |
| 단위 | 날짜·발화자·멀티라인 파싱, 통계 기대값, 상태 전이, 결과 검증 |
| 통합 | 저장·조회·소유권, RLS, 비공개 Storage, 모의 AI 정상·지연·실패 |
| E2E | 인증 → 업로드 → 분석 요청 → 상태·결과 조회, 타인 접근 거절, 일정 후보 확인·수정 |

합성 대화를 사용한다. 실제 개인 대화를 픽스처로 저장하지 않는다. DB 테스트는 운영 데이터와 분리한다. 루트 `pnpm test`는 빌드 후 tests/health.test.cjs의 상태 확인·Swagger 통합 테스트를 실행한다. 위 표의 도메인 기능 검증은 해당 기능 구현 시 추가하며, 테스트 더블은 외부 연결 경계에 적용한다.

## ESLint 기준 경로 수정 · 2026-10-03

편집기에서 프론트·백엔드 설정을 함께 로드하면 TypeScript parser의 tsconfigRootDir 자동 추론이 충돌했다. 각 앱의 eslint.config.mjs에 parserOptions.tsconfigRootDir = import.meta.dirname을 명시했다. 두 앱 lint와 동일 Node 프로세스에서 양쪽 설정 로드·기준 경로·소스 파싱 검증을 통과했다. 타입 기반 lint 설정과 런타임 동작은 변경하지 않았다.
