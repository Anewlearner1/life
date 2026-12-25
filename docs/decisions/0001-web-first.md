# 0001 先做網頁，再用同一份程式做成手機 app

2026-12-25。第 1 到 3 步採用；第 4 步是暫定，第一個作品要上架時再確認。

## 情況

- 作品先做成網頁，之後把其中一些做成手機 app。
- 程式由 Claude 寫，每次對話都從頭開始。用到的東西越少、越普遍，越不容易出錯。
- 每個作品彼此不相干，可以各自選最簡單的做法。

## 決定

| 步驟 | 什麼時候 | 用什麼 |
|---|---|---|
| 1 | 單頁的小作品 | 一個 `index.html`，不用安裝，也不用打包 |
| 2 | 要存資料、要測試規則，或超過一千行左右 | Vite、TypeScript、Vitest；畫面的狀態變多才加 React |
| 3 | 要放進手機 | 做成可以加到主畫面、離線也能開的網頁（PWA）。不用錢，也不用審查 |
| 4 | 要上架，或需要網頁做不到的手機功能 | 用 Capacitor 把同一份網頁包成 app |

需要登入或多人共用資料時，再另外決定伺服器和資料庫，寫成下一篇紀錄。已經用其他技術做好的作品維持原樣。

## 考慮過，沒有選

- **Expo（React Native）**：[一份程式可以同時做網頁和 app](https://expo.dev/router)，手感最接近原生。但畫面要用它自己的元件寫，現有的網頁和 canvas 遊戲都不能直接搬過去。
- **Flutter**：要換一種語言，網頁版還要先[下載好幾 MB 的引擎](https://flutter.dev/blog/whats-new-in-flutter-3-50)，很難在 2.5 秒內出現主要內容（U6）。
- **Next.js**：適合需要伺服器的網站。包成 app 要先匯出成靜態檔案，它的伺服器功能大多[不能匯出](https://nextjs.org/docs/app/guides/static-exports)。

## 放棄了什麼

- 手勢很多、動畫很複雜的 app，不會像原生的那麼順。
- Apple [不收只是把網站包起來的 app](https://developer.apple.com/app-store/review/guidelines/)（4.2 條）。要上架的作品得有網站給不了的東西，例如通知或相機。

上架還需要錢和設備，所以第 4 步一定先問使用者：

- iPhone：開發者帳號[每年 99 美元](https://developer.apple.com/programs/whats-included/)，而且[要有 Mac 才能打包](https://capacitorjs.com/docs/ios)。
- Android：開發者帳號[一次 25 美元](https://support.google.com/googleplay/android-developer/answer/6112435?hl=en)。新的個人帳號要先找 [12 個人連續測試 14 天](https://support.google.com/googleplay/android-developer/answer/14151465?hl=en)才能公開。

## 現在就要守住的事

做到這些，之後不管用哪一種方式做成 app，核心規則和使用者的資料都能直接帶過去。編號在[程式碼準則](../code-guidelines.md)裡。

- **A1**：核心規則不碰瀏覽器，可以整份搬走。
- **S2**：捨不得丟的資料不能只放在瀏覽器裡，app 讀不到。
- **S3**：字型和程式庫放進專案，離線時才打得開。
- **U8**：先做手機寬度，不依賴滑鼠。

## 什麼時候重新考慮

- 第一個作品要上架時。先查 Capacitor 當時的版本、費用和審查規定。
- 有作品需要網頁給不了的順暢度時，只有那個作品改用 Expo。
