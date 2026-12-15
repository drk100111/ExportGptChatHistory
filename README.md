# 대화 아카이브

ChatGPT 데이터 내보내기 ZIP에서 선택한 대화를 Markdown으로 저장하는 TypeScript·Vite 정적 웹앱입니다. ZIP을 읽고 변환 결과를 만드는 과정은 모두 브라우저에서 이루어집니다.

## 사용 방법

1. ChatGPT의 **설정 → 데이터 제어 → 데이터 내보내기**에서 ZIP을 받습니다.
2. 앱에서 ZIP을 열면 대화 제목과 변환할 메시지 수를 확인할 수 있습니다. ZIP 안의 `conversations.json`, `conversations-001.json`, `conversations_2.json` 등 번호가 붙은 파일을 함께 읽습니다. 폴더 안의 대화 JSON도 지원합니다.
3. 필요하면 시작일이나 종료일을 입력합니다. 한국 시간으로 시작일 자정부터 종료일이 끝날 때까지 포함합니다. 한쪽 날짜만 입력하면 그 경계만 적용합니다. 시간 정보가 없는 메시지는 날짜를 모두 비웠을 때 변환에 포함됩니다.
4. 목록에서 대화를 고르고 **Markdown ZIP 다운로드**를 누릅니다. ZIP에는 고른 대화별로 Markdown 파일이 하나씩 들어갑니다.

내보내기 데이터의 활성 분기를 기준으로 화면에 표시되던 사용자와 ChatGPT 메시지를 변환합니다. 활성 분기를 식별할 수 없는 대화는 메시지 시간을 기준으로 정렬합니다. 이미지나 오디오 첨부는 Markdown 본문에 첨부 유형으로 표시합니다.

## 개발

Node.js 22.18 이상이 필요하며 GitHub Actions에서는 Node.js 24를 사용합니다.

```sh
npm ci
npm run dev
```

터미널에 표시되는 주소를 브라우저에서 엽니다. 테스트와 프로덕션 빌드는 다음 명령으로 실행합니다.

```sh
npm test
npm run build
```

## GitHub Pages 배포

1. GitHub 저장소에서 **Settings → Pages → Build and deployment**로 이동하고 **Source**를 **GitHub Actions**로 설정합니다.
2. 코드를 `main` 브랜치에 올립니다. 이미 올라가 있다면 **Actions → Deploy to GitHub Pages → Run workflow**에서 배포를 시작할 수 있습니다.
3. 워크플로가 끝나면 **Settings → Pages**에서 게시된 주소를 확인합니다.

빌드 결과는 `dist/`에 저장되며, 상대 경로를 사용해 저장소 이름이 붙은 Pages 주소에서도 열 수 있습니다.
