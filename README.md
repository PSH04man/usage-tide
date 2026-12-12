# usage-tide

Claude 데스크톱 앱 Code 탭의 배경 모드.

- 어항(도트): 5시간 사용량만큼 물이 찬다. 점선은 주간 사용량이다. 물고기 넷이 헤엄치고, 화면을 누르면 물결이 인다.
- 난주 어항(도트): 5시간 사용량만큼 물이 차고(0%일 때 화면의 40%부터), 왼쪽 유리벽의 달팽이가 주간 사용량을 같은 눈금으로 가리킨다.
- 트리(도트 크리스마스): 사용량 표시는 없다.
- `/backdrop 어항` · `/backdrop 난주` · `/backdrop 트리` · `/backdrop 끄기` · `/backdrop 켜기`로 고른다. 이름 없이 `/backdrop`만 치면 다음 배경으로 넘어간다. `/usage-tide`로 써도 똑같다. 고른 배경은 그 세션에만 적용된다.
- 새 세션은 어항 → 난주 어항 → 트리 순서로 다음 배경이 켜진다. 같은 세션을 다시 열면 그 세션의 배경이 그대로 나온다.

## 설치

```
claude plugin install usage-tide --marketplace PSH04man/usage-tide
```

데스크톱 앱에서는 입력창 옆 + → Plugins → Add marketplace `PSH04man/usage-tide` → Add plugin.
Claude 데스크톱 앱의 Code 탭에서만 보인다. 앱을 최신으로 업데이트하고, 설치한 뒤 새 세션을 연다.
