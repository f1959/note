# Note

GitHub Pages에서 실행하는 개인 노트입니다. Firebase Authentication으로 로그인하고 Firestore에 계정별 노트와 저장 이력을 보관합니다. File과 함께 쓰는 Supabase 예약 작업이 만료된 데이터를 정리합니다.

## 노트 사용법

- **로그인** — 일반 사용자와 관리자 모두 ID 또는 이메일과 현재 Firebase 비밀번호를 입력합니다. ID만 입력한 경우 `@f1959.com`을 붙여 로그인 식별자로 사용합니다. 신규 가입은 닫혀 있습니다.
- **비밀번호 변경** — 로그인 후 상단의 아이디를 확인하고 **비밀번호 변경**을 누르세요. 현재 비밀번호, 새 비밀번호, 새 비밀번호 확인을 입력한 뒤 **변경하기**를 누릅니다. 이메일 수신 없이 현재 계정을 다시 인증합니다. 관리자도 자신의 비밀번호만 변경할 수 있습니다. 새 비밀번호는 현재 비밀번호, 아이디, 이메일과 다르게 설정하세요. 같은 계정으로 다른 기기나 ZIP 전송 도구에 로그인할 때도 새 비밀번호를 사용하세요.
- **비밀번호를 잊은 경우** — 현재 비밀번호를 모르면 이 화면에서 변경할 수 없습니다. 실제로 메일을 받을 수 없는 로그인 식별자에는 재설정 메일을 보내지 마세요. 프로젝트 관리자는 본인 확인을 거쳐 기존 계정의 UID를 보존하는 복구 방식을 사용하세요.
- **찾기와 정리** — 제목과 본문을 검색하고 폴더, 미분류, 즐겨찾기로 좁힐 수 있습니다. 편집창에서 폴더를 입력하거나 별표를 선택한 뒤 **Commit changes**로 저장하세요.
- **폴더 이름 변경** — 왼쪽에서 폴더를 고르고 **이름 변경**을 누르세요. 해당 노트 수를 확인한 뒤 새 이름을 입력하고 **변경**을 누릅니다. 빈 이름, 80자를 넘는 이름, 사용 중인 폴더 이름, ‘모든 폴더’와 ‘미분류’는 사용할 수 없습니다.
- **폴더 삭제** — 왼쪽 폴더 필터에서 폴더를 고르고 **폴더 삭제**를 누르세요. 확인하면 해당 폴더의 모든 활성 노트가 **미분류**로 이동합니다.
- 두 작업 모두 검색이나 즐겨찾기에서 보이지 않는 활성 노트까지 포함합니다. 본문, 첨부 파일, 즐겨찾기와 저장 이력은 유지됩니다. 휴지통의 노트는 원래 폴더 정보를 보존하므로 복원 시 기존 폴더가 다시 나타날 수 있습니다. 노트가 많으면 50개씩 처리하며 도중에 충돌이 발생하면 완료된 수가 표시됩니다.
- **초안과 충돌** — 브라우저에 계정·노트별 초안을 임시 보관합니다. 다른 창에서 먼저 저장한 경우 서버 원본을 확인하거나 사본을 저장할 수 있습니다. 로그아웃하면 로컬 초안이 삭제됩니다. 브라우저 저장 공간에 문제가 있으면 탭을 닫기 전에 저장하세요.
- **첨부** — 파일을 선택하거나 편집창에 캡처를 붙여 넣으세요. 저장할 때 함께 업로드됩니다. 노트당 최대 8개, 총 4 MiB이며 파일별 512 KiB 단위로 계산한 조각 수가 총 9개 이하여야 합니다. 이미지는 미리 볼 수 있습니다. 초안에서 첨부를 제거해도 이전 버전에는 남습니다.
- **버전 복원** — 저장 이력에서 **비교**를 누르면 이전 버전과 현재 편집본의 차이가 표시됩니다. 새 노트로 복원하거나 편집창에 불러와 확인한 뒤 새 버전으로 저장할 수 있습니다.
- **휴지통** — 노트를 하나씩 또는 여러 개 선택해 이동할 수 있습니다. 이동 후 **7일** 동안 이력과 첨부를 포함해 복원할 수 있습니다. 기간이 지나면 복원이 차단되고 예약 작업이 해당 노트와 관련 기록을 영구 삭제합니다. 사용 중인 노트는 저장한 지 오래돼도 유지됩니다.
- **관리자** — 사용자별 저장 이력과 최근 7일간의 삭제 이력을 조회합니다. 계정·작성자, 기간, 제목·본문·메시지로 검색하고 **다음 기록 검색**으로 더 오래된 결과를 확인하세요.

### 백업과 가져오기

**백업 · 복원**에서 JSON 전체 백업을 받으면 모든 폴더의 저장된 노트, 즐겨찾기, 저장 이력, 첨부, 복원 기한 안의 휴지통 항목이 포함됩니다. 미저장 초안은 빠집니다. TXT는 각 노트의 현재 본문을 한 파일로 모읍니다. 백업 파일은 평문이므로 안전한 위치에 보관하세요.

JSON 가져오기에서 목록과 중복 제외 수를 확인하고 **새 노트로 복원**을 누르세요. 기존 노트는 유지되고 휴지통 항목도 새 일반 노트가 됩니다. 중간에 실패하면 결과를 확인하세요. 일부 사본이 `(복원 중)` 상태로 남을 수 있습니다.

## 배포

1. Firebase에서 이메일/비밀번호 로그인을 켜고 계정과 기본 Firestore 데이터베이스를 준비합니다. [main.js](main.js)의 `firebaseConfig`, `EMAIL_DOMAIN`, `ADMIN_EMAILS`와 [firestore.rules](firestore.rules)의 관리자 조건을 확인합니다. 기존 계정만 사용하려면 [Authentication 설정](https://firebase.google.com/docs/auth/users)의 **User actions**에서 **Enable create (sign-up)**을 끕니다. 설정은 사이트 배포와 별개입니다.
2. 아래 순서로 정리 계정을 준비하고 Firestore 규칙을 게시합니다. GitHub Pages는 `main` 브랜치의 루트에서 [index.html](index.html), [main.js](main.js), [addons.js](addons.js), [addons.css](addons.css)를 함께 제공합니다. `server.js`와 `public/`은 별도 편집기입니다.
3. 일반 계정의 저장·복원, 관리자 조회와 예약 작업의 권한 검사를 확인한 후 예약을 활성화합니다.

### File과 공유하는 정리 작업

이미 등록한 정리 계정은 신규 가입을 차단해도 기존 UID를 사용합니다. 계정을 삭제하거나 다시 생성하지 마세요. 아래의 최초 구성 절차에서 신규 가입이 차단된 경우, 관리자가 정리 계정을 먼저 등록하고 Vault에 해당 계정의 로그인 정보를 설정한 뒤 연결합니다. 기존 설치에 최초 구성 명령을 다시 실행할 필요는 없습니다.

1. [File 마이그레이션](https://github.com/f1959/file/tree/main/supabase/migrations)에서 `delivery`와 `retention_setup`을 순서대로 적용합니다. 대상 프로젝트 및 `file_ops.dispatch`의 함수 주소를 확인합니다. 호출 키와 정리 계정 비밀번호는 Supabase Vault에 둡니다.
2. [maintenance/index.ts](maintenance/index.ts)와 [maintenance/firestore.ts](maintenance/firestore.ts)를 Supabase Edge Function `retention-worker`로 함께 배포합니다. 배포본의 `project`를 확인하고 `__FIREBASE_WEB_KEY__`를 Firebase 웹 앱의 `apiKey`로 바꿉니다. 함수는 `verify_jwt=false`로 배포하고 Vault의 전용 Bearer 키를 서버에서 검증합니다. 서비스 역할 키와 로그인 정보는 Pages나 저장소에 넣지 않습니다.
3. Supabase SQL 편집기에서 작업 소유자로 `select file_ops.dispatch('provision')`을 실행합니다. 반환된 요청 번호로 `net._http_response`의 성공 여부를 확인한 뒤 `select firebase_uid from file_ops.maintenance`로 정리 계정 UID를 확인합니다.
4. `firestore.rules` **배포용 사본**의 `__CLEANER_UID__`를 이 UID로 바꿔 Firebase 콘솔의 Firestore 규칙에 게시합니다. `select file_ops.dispatch('check')`로 받은 요청 번호에 해당하는 `net._http_response`의 응답에서 `authenticated`와 두 `expiryQueries` 결과가 모두 `true`인지 확인합니다. 이 검사는 문서 본문 없이 [Firestore 집계 쿼리](https://firebase.google.com/docs/firestore/reference/rest/v1/projects.databases.documents/runAggregationQuery)로 만료된 노트 수(`pending.notes`)와 삭제 기록 수(`pending.audits`)만 확인합니다. 조회가 실패하면 해당 값은 `null`입니다.
5. File의 다운로드 함수와 새 클라이언트도 준비된 뒤 `activate_delivery` 마이그레이션을 적용합니다. 이 단계에서 File 접근 정책이 바뀌고 `file-note-retention`이 15분마다 `run`을 호출합니다. **`run`은 실제 삭제를 수행합니다.**

정리 작업은 7일에 시계 오차 여유 2분을 더해 만료 여부를 확인합니다. 노트의 저장 이력·첨부 조각과 관리자 저장 기록을 먼저 정리합니다. 복원한 노트의 만료된 삭제 로그만 남은 경우 해당 로그만 삭제합니다. 처리 한도에 도달하거나 일부 작업이 실패하면 다음 실행에서 이어서 처리합니다. 응답의 `notes.errors`, `notes.limited`, `files.failed`를 확인하세요.

## 로컬 검증

Node.js 24.15 이상 24.x와 pnpm을 사용합니다. 모의 Firebase 클라이언트 및 HTTP 응답으로 테스트합니다.

```sh
pnpm install --frozen-lockfile
pnpm run check
node --test tests/editor.test.cjs tests/addons.test.cjs maintenance/firestore.test.mjs
```

### Firestore 규칙과 정리 작업 통합 테스트

Firebase CLI와 Java가 설치된 환경에서 별도 임시 폴더를 만듭니다. 여기에 `firestore.rules`를 복사하고 **테스트 사본에서만** `__CLEANER_UID__`를 `unitCleanerForTests1234567890`으로 바꿉니다. 같은 폴더에 다음 `firebase.json`을 만듭니다.

```json
{
  "firestore": { "rules": "firestore.rules" },
  "emulators": { "firestore": { "host": "127.0.0.1", "port": 18080 } }
}
```

임시 폴더에서 `firebase emulators:start --only firestore --project demo-note`를 실행합니다. 다른 터미널에서 Note 저장소 루트로 이동해 다음 명령을 실행합니다.

```sh
node tests/rules.mjs
```

테스트는 `127.0.0.1:18080`의 `demo-note` 프로젝트에서 `verify_` 접두사가 붙은 테스트 데이터로 계정 격리, 첨부 저장, 휴지통 복원, 만료 데이터 정리를 검증합니다. 테스트 UID가 포함된 규칙은 운영에 게시하지 마세요.
