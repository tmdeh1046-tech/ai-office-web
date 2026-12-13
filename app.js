/* AI 비서실 대시보드
 * - Google 로그인 게이트: 세션 토큰은 sessionStorage에만 보관, 탭을 닫으면 사라집니다.
 * - 비서실 지시: 대상 선택 → 1회 질문 → 25초마다 새 답 확인, 화면에 뜨면 즉시 ack.
 * - 에이전트 채팅방: 28초마다 피드 동기화, 말풍선 3색, 화면 비우기/되돌리기는 이 브라우저에서만.
 * - 비밀값은 없습니다. config.js의 공개 값 두 개만 사용합니다.
 */
(function () {
  "use strict";

  var CONFIG = window.AI_OFFICE_CONFIG || {};
  var STORE_KEYS = {
    token: "ai-office.session",
    user: "ai-office.user",
    mode: "ai-office.mode",
    turns: "ai-office.turns",
    cleared: "ai-office.cleared",
    tab: "ai-office.tab",
  };
  var POLL_MS = { desk: 25000, room: 28000 };
  var HEADER_RE = /^\s*\[자동\s*회의\s*(\d+)\s*\/\s*(\d+)\]\s*주제\s*[:：]\s*([\s\S]*)$/;
  var LABEL = { pickle: "피클 AI", muse: "메타 뮤즈" };

  var state = {
    token: "",
    user: null,
    items: [],
    tab: "desk",
    mode: "once",
    turns: 4,
    cleared: new Set(),
    undoStack: [],
    acked: new Set(),
    busy: false,
    pollTimer: null,
    quickTimers: [],
  };

  var el = {};

  /* ------------------------------------------------------------ helpers */
  function $(id) {
    return document.getElementById(id);
  }

  function readJson(key) {
    try {
      var raw = sessionStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (err) {
      return null;
    }
  }

  function writeJson(key, value) {
    try {
      sessionStorage.setItem(key, JSON.stringify(value));
    } catch (err) {
      /* storage full or blocked: the UI still works without it */
    }
  }

  function relayUrl() {
    return String(CONFIG.RELAY_URL || "")
      .trim()
      .replace(/\/+$/, "");
  }

  function configState() {
    var clientId = String(CONFIG.GOOGLE_CLIENT_ID || "");
    var url = relayUrl();
    var missing = [];
    if (!clientId || /YOUR_GOOGLE_CLIENT_ID/i.test(clientId)) missing.push("GOOGLE_CLIENT_ID");
    if (!url || /YOUR-RELAY-SERVICE/i.test(url) || !/^https?:\/\//.test(url)) missing.push("RELAY_URL");
    return { ready: missing.length === 0, missing: missing };
  }

  function errorMessage(data, status) {
    var detail = data && (data.error || data.detail);
    if (typeof detail === "string") {
      var map = {
        authentication_required: "로그인이 필요해요.",
        invalid_api_key: "서버 키가 맞지 않아요.",
        invalid_session: "세션이 올바르지 않아요.",
        session_expired: "세션이 만료됐어요.",
        email_not_allowed: "허용되지 않은 계정이에요.",
        invalid_google_token: "구글 로그인을 확인하지 못했어요.",
        google_client_id_missing: "서버에 GOOGLE_CLIENT_ID가 설정되지 않았어요.",
        rate_limited: "요청이 잠깐 막혔어요.",
        message_empty: "내용을 입력해 주세요.",
        item_not_found: "그 항목을 찾지 못했어요.",
      };
      return map[detail] || detail;
    }
    if (detail && typeof detail === "object") {
      if (detail.error === "already_replied") return "이미 답변된 항목이에요.";
      if (Array.isArray(detail) || Array.isArray(detail.detail)) return "입력 값을 확인해 주세요.";
      return String(detail.error || JSON.stringify(detail));
    }
    return "요청을 처리하지 못했어요 (" + status + ")";
  }

  function ApiError(message, status) {
    this.name = "ApiError";
    this.message = message;
    this.status = status || 0;
  }
  ApiError.prototype = Object.create(Error.prototype);

  async function api(path, options) {
    options = options || {};
    if (!state.token) throw new ApiError("로그인이 필요해요.", 401);
    var headers = { Accept: "application/json", Authorization: "Bearer " + state.token };
    var init = { method: options.method || "GET", headers: headers };
    if (options.body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(options.body);
    }
    var res;
    try {
      res = await fetch(relayUrl() + path, init);
    } catch (err) {
      throw new ApiError("릴레이 서버에 연결하지 못했어요. 잠시 뒤 다시 시도해 주세요.", 0);
    }
    if (res.status === 401) {
      signOut("세션이 만료됐어요. 다시 로그인해 주세요.");
      throw new ApiError("세션이 만료됐어요.", 401);
    }
    var data = null;
    try {
      data = await res.json();
    } catch (err) {
      data = null;
    }
    if (res.status === 429) {
      var retry = Number(res.headers.get("Retry-After") || 30);
      throw new ApiError("요청이 잠깐 막혔어요. " + retry + "초 뒤에 다시 시도해 주세요.", 429);
    }
    if (!res.ok) throw new ApiError(errorMessage(data, res.status), res.status);
    return data;
  }

  function formatTime(iso) {
    if (!iso) return "";
    var date = new Date(iso);
    if (isNaN(date.getTime())) return "";
    return date.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false });
  }

  function stripHeader(text) {
    var raw = String(text || "").trim();
    var lines = raw.split("\n");
    if (!lines.length) return raw;
    var match = HEADER_RE.exec(lines[0]);
    if (!match) return raw;
    var rest = lines.slice(1).join("\n").trim();
    return rest || String(match[3] || "").trim();
  }

  function topicOf(item) {
    if (item.topic) return item.topic;
    var match = HEADER_RE.exec(String(item.message || "").trim().split("\n")[0] || "");
    if (match) return String(match[3] || "").trim();
    return String(item.message || "").trim().split("\n")[0];
  }

  function answererOf(item) {
    return item.source === "pickle" ? "pickle" : "muse";
  }

  function isMeeting(item) {
    return Boolean(item.meeting_id) && Number(item.max_turns || 1) > 1;
  }

  /* --------------------------------------------------------------- gate */
  function setGateStatus(message, isError) {
    el.gateStatus.textContent = message || "";
    el.gateStatus.className = "status-line" + (isError ? " is-error" : "");
  }

  function showGate(message, isError) {
    el.app.hidden = true;
    el.gate.hidden = false;
    if (message) setGateStatus(message, isError);
    mountGoogleButton();
  }

  function mountGoogleButton() {
    var cfg = configState();
    el.configWarning.hidden = cfg.ready;
    if (!cfg.ready) {
      setGateStatus("설정이 아직 비어 있어요: " + cfg.missing.join(", "), true);
      return;
    }
    if (el.gsiButton.dataset.mounted === "1") return;

    var tries = 0;
    var timer = setInterval(function () {
      tries += 1;
      if (window.google && window.google.accounts && window.google.accounts.id) {
        clearInterval(timer);
        window.google.accounts.id.initialize({
          client_id: CONFIG.GOOGLE_CLIENT_ID,
          callback: handleCredential,
          auto_select: false,
          ux_mode: "popup",
          locale: "ko",
        });
        window.google.accounts.id.renderButton(el.gsiButton, {
          type: "standard",
          theme: "filled_black",
          size: "large",
          shape: "pill",
          text: "signin_with",
          logo_alignment: "left",
          width: 300,
        });
        el.gsiButton.dataset.mounted = "1";
      } else if (tries > 100) {
        clearInterval(timer);
        setGateStatus("구글 로그인 스크립트를 불러오지 못했어요. 새로고침해 주세요.", true);
      }
    }, 150);
  }

  async function postGoogleIdToken(idToken) {
    var res = await fetch(relayUrl() + "/api/auth/google", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ id_token: idToken }),
    });
    var data = null;
    try {
      data = await res.json();
    } catch (err) {
      data = null;
    }
    if (!res.ok) throw new ApiError(errorMessage(data, res.status), res.status);
    return data;
  }

  async function handleCredential(response) {
    if (!response || !response.credential) {
      setGateStatus("구글 로그인 응답을 받지 못했어요.", true);
      return;
    }
    setGateStatus("확인 중…");
    try {
      var data = await postGoogleIdToken(response.credential);
      state.token = data.token;
      state.user = { email: data.email, name: data.name || "", expiresAt: data.expires_at };
      sessionStorage.setItem(STORE_KEYS.token, state.token);
      writeJson(STORE_KEYS.user, state.user);
      setGateStatus("");
      enterApp();
    } catch (err) {
      setGateStatus(err.message, true);
    }
  }

  function signOut(message, isError) {
    stopPolling();
    state.token = "";
    state.user = null;
    state.items = [];
    state.cleared = new Set();
    state.undoStack = [];
    state.acked = new Set();
    sessionStorage.removeItem(STORE_KEYS.token);
    sessionStorage.removeItem(STORE_KEYS.user);
    sessionStorage.removeItem(STORE_KEYS.cleared);
    if (window.google && window.google.accounts && window.google.accounts.id) {
      try {
        window.google.accounts.id.disableAutoSelect();
      } catch (err) {
        /* ignore */
      }
    }
    showGate(message, isError);
  }

  function enterApp() {
    el.gate.hidden = true;
    el.app.hidden = false;
    el.whoEmail.textContent = (state.user && state.user.email) || "";
    applyTab(state.tab, true);
    applyMode(state.mode, true);
    applyTurns(state.turns, true);
    syncFeed();
    schedulePolling();
  }

  /* ------------------------------------------------------------- polling */
  function schedulePolling() {
    stopPolling();
    if (document.hidden) return;
    var interval = state.tab === "room" ? POLL_MS.room : POLL_MS.desk;
    state.pollTimer = setInterval(function () {
      syncFeed();
    }, interval);
  }

  function stopPolling() {
    if (state.pollTimer) {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
    state.quickTimers.forEach(function (timer) {
      clearTimeout(timer);
    });
    state.quickTimers = [];
  }

  function scheduleQuickSync() {
    [2000, 6000, 15000].forEach(function (delay) {
      state.quickTimers.push(
        setTimeout(function () {
          syncFeed();
        }, delay)
      );
    });
  }

  async function syncFeed() {
    if (!state.token || document.hidden) return;
    try {
      var data = await api("/api/agent-chat/feed?limit=100");
      state.items = Array.isArray(data.items) ? data.items : [];
      renderAll();
      ackVisible();
    } catch (err) {
      if (err.status !== 401) {
        setStatus(state.tab === "room" ? el.roomStatus : el.deskStatus, err.message, "error");
      }
    }
  }

  function ackVisible() {
    var ids = state.items
      .filter(function (item) {
        return !item.acked && !state.acked.has(item.id);
      })
      .map(function (item) {
        return item.id;
      });
    if (!ids.length) return;
    ids.forEach(function (id) {
      state.acked.add(id);
    });
    api("/api/muse-chat/ack", { method: "POST", body: { ids: ids } }).catch(function () {
      ids.forEach(function (id) {
        state.acked.delete(id);
      });
    });
  }

  /* -------------------------------------------------------------- render */
  function setStatus(node, message, kind) {
    node.textContent = message;
    node.className = "status-line" + (kind === "waiting" ? " is-waiting" : kind === "error" ? " is-error" : "");
  }

  function renderAll() {
    renderDesk();
    renderRoom();
    renderTabBadges();
  }

  function renderTabBadges() {
    var pendingQuestions = state.items.filter(function (item) {
      return item.status === "pending" && !isMeeting(item);
    }).length;
    var pendingRoom = state.items.filter(function (item) {
      return item.status === "pending";
    }).length;
    setTabBadge("desk", pendingQuestions);
    setTabBadge("room", pendingRoom);
  }

  function setTabBadge(tab, count) {
    var button = document.querySelector('.tab[data-tab="' + tab + '"]');
    if (!button) return;
    var existing = button.querySelector(".badge-dot");
    if (existing) existing.remove();
    if (count > 0) {
      var dot = document.createElement("span");
      dot.className = "badge-dot";
      dot.textContent = String(count);
      button.appendChild(dot);
    }
  }

  function renderDesk() {
    var questions = state.items.filter(function (item) {
      return !isMeeting(item);
    });
    questions.sort(function (a, b) {
      return String(b.created_at || "").localeCompare(String(a.created_at || ""));
    });
    questions = questions.slice(0, 40);

    el.deskList.textContent = "";
    el.deskCount.textContent = String(questions.length);
    el.deskEmpty.hidden = questions.length > 0;

    questions.forEach(function (item) {
      var li = document.createElement("li");
      li.className = "desk-item";

      var head = document.createElement("div");
      head.className = "desk-head";

      var target = document.createElement("span");
      var toPickle = item.source === "pickle";
      target.className = "target-pill " + (toPickle ? "is-pickle" : "is-muse");
      target.textContent = toPickle ? "🥒 피클 AI" : "🎵 메타 뮤즈";
      head.appendChild(target);

      var time = document.createElement("span");
      time.textContent = formatTime(item.created_at);
      head.appendChild(time);

      var statePill = document.createElement("span");
      statePill.className = "state-pill" + (item.status === "done" ? " is-done" : "");
      statePill.textContent = item.status === "done" ? "답변 완료" : "답변 대기";
      head.appendChild(statePill);

      var question = document.createElement("p");
      question.className = "desk-q";
      question.textContent = stripHeader(item.message);

      var answer = document.createElement("p");
      if (item.status === "done") {
        answer.className = "desk-a";
        answer.textContent = item.reply || "";
      } else {
        answer.className = "desk-a is-pending";
        answer.textContent = toPickle ? "피클 AI가 5분 안에 확인해요…" : "메타 뮤즈가 곧 답해요…";
      }

      li.appendChild(head);
      li.appendChild(question);
      li.appendChild(answer);
      el.deskList.appendChild(li);
    });

    var waiting = questions.filter(function (item) {
      return item.status === "pending";
    }).length;
    if (waiting > 0) {
      setStatus(el.deskStatus, "다음 답변을 기다려요 · " + waiting + "건", "waiting");
    } else {
      setStatus(el.deskStatus, "모두 확인했어요 · 25초마다 새 소식을 확인해요");
    }
  }

  function userBubbleRow(text, item, tag) {
    var row = document.createElement("div");
    row.className = "row is-user";
    var bubble = document.createElement("div");
    bubble.className = "bubble bubble-user";
    bubble.textContent = text;
    var meta = document.createElement("span");
    meta.className = "bubble-meta";
    meta.textContent = (tag ? tag + " · " : "") + formatTime(item.created_at);
    bubble.appendChild(meta);
    row.appendChild(bubble);
    return row;
  }

  function aiBubbleRow(author, text, item) {
    var row = document.createElement("div");
    row.className = "row is-ai is-" + author;

    var avatar = document.createElement("div");
    avatar.className = "avatar";
    avatar.textContent = author === "pickle" ? "🥒" : "🎵";

    var bubble = document.createElement("div");
    bubble.className = "bubble";
    bubble.textContent = text;

    var meta = document.createElement("span");
    meta.className = "bubble-meta";
    meta.textContent = (author === "pickle" ? LABEL.pickle : LABEL.muse) + " · " + formatTime(item.replied_at);
    bubble.appendChild(meta);

    row.appendChild(avatar);
    row.appendChild(bubble);
    return row;
  }

  function badgeRow(item) {
    var pending = item.status === "pending";
    var target = item.source === "pickle" ? "피클AI" : "메타 뮤즈";
    var badge = document.createElement("div");
    badge.className = "badge-row" + (pending ? " is-live" : "");
    var text = "🤝 회의 " + item.turn_index + "/" + item.max_turns + " · ";
    text += pending ? target + "에게 전달 중" : target + "의 답변";
    badge.textContent = text;
    return badge;
  }

  function typingRow(author) {
    var row = document.createElement("div");
    row.className = "typing";
    row.textContent =
      author === "pickle" ? "🥒 피클 AI가 최대 5분 안에 답해요…" : "🎵 메타 뮤즈가 답을 준비하고 있어요…";
    return row;
  }

  function renderRoom() {
    var visible = state.items.filter(function (item) {
      return !state.cleared.has(item.id);
    });

    // 위로 올려 지난 대화를 읽는 중에는 새로고침이 와도 스크롤을 끌어내리지 않습니다.
    var stream = el.roomStream;
    var nearBottom = stream.scrollHeight - stream.scrollTop - stream.clientHeight < 90;

    stream.textContent = "";
    el.roomEmpty.hidden = visible.length > 0;

    var meetingPending = null;

    visible.forEach(function (item) {
      var meeting = isMeeting(item);
      var showAsUser = !meeting || Number(item.turn_index) === 1;
      var bodyText = stripHeader(item.message);

      if (meeting && Number(item.turn_index) === 1) {
        bodyText = topicOf(item) || bodyText;
      }
      if (!bodyText) bodyText = topicOf(item);

      if (showAsUser) {
        var tag = meeting ? "🤝 회의 " + item.turn_index + "/" + item.max_turns : "";
        el.roomStream.appendChild(userBubbleRow(bodyText, item, tag));
      } else {
        el.roomStream.appendChild(badgeRow(item));
      }

      if (item.status === "done" && item.reply) {
        el.roomStream.appendChild(aiBubbleRow(answererOf(item), item.reply, item));
      } else if (item.status === "pending") {
        el.roomStream.appendChild(typingRow(answererOf(item)));
        if (meeting && !meetingPending) meetingPending = item;
      }
    });

    if (meetingPending) {
      setStatus(
        el.roomStatus,
        "🤝 회의 " + meetingPending.turn_index + "/" + meetingPending.max_turns + " 진행 중 · 다음 답변을 기다려요",
        "waiting"
      );
    } else {
      var pending = visible.filter(function (item) {
        return item.status === "pending";
      }).length;
      if (pending > 0) {
        setStatus(el.roomStatus, "다음 답변을 기다려요 ×" + pending, "waiting");
      } else {
        setStatus(el.roomStatus, "모두 확인했어요 · 28초마다 새 소식을 확인해요");
      }
    }

    if (nearBottom) stream.scrollTop = stream.scrollHeight;
    updateUndoButton();
  }

  function updateUndoButton() {
    el.roomUndo.hidden = state.undoStack.length === 0;
  }

  /* ----------------------------------------------------------- operators */
  function applyTab(tab, silent) {
    state.tab = tab === "room" ? "room" : "desk";
    sessionStorage.setItem(STORE_KEYS.tab, state.tab);
    document.querySelectorAll(".tab").forEach(function (button) {
      var active = button.dataset.tab === state.tab;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-selected", active ? "true" : "false");
    });
    el.tabDesk.classList.toggle("is-active", state.tab === "desk");
    el.tabRoom.classList.toggle("is-active", state.tab === "room");
    if (!silent) {
      syncFeed();
      schedulePolling();
    }
  }

  function applyMode(mode, silent) {
    state.mode = mode === "meeting" ? "meeting" : "once";
    sessionStorage.setItem(STORE_KEYS.mode, state.mode);
    document.querySelectorAll(".mode").forEach(function (button) {
      button.classList.toggle("is-active", button.dataset.mode === state.mode);
    });
    el.turnPills.hidden = state.mode !== "meeting";
    updatePlaceholder();
    if (!silent) {
      el.roomStatus && setStatus(el.roomStatus, statusForCurrentView());
    }
  }

  function applyTurns(turns, silent) {
    var allowed = [4, 6, 8];
    state.turns = allowed.indexOf(Number(turns)) >= 0 ? Number(turns) : 4;
    sessionStorage.setItem(STORE_KEYS.turns, String(state.turns));
    document.querySelectorAll(".pill").forEach(function (button) {
      button.classList.toggle("is-active", Number(button.dataset.turns) === state.turns);
    });
    updatePlaceholder();
    if (!silent) el.roomStatus && setStatus(el.roomStatus, statusForCurrentView());
  }

  function updatePlaceholder() {
    if (!el.roomInput) return;
    el.roomInput.placeholder =
      state.mode === "meeting"
        ? "예) 이번 주 워크숍 준비 계획을 " + state.turns + "턴 회의로 점검해 줘"
        : "무엇이든 물어보세요";
  }

  function statusForCurrentView() {
    if (state.mode === "meeting") {
      return "🤝 자동 회의 " + state.turns + "턴 · 뮤즈부터 시작해요";
    }
    return "다음 답변을 기다려요";
  }

  function persistCleared() {
    writeJson(STORE_KEYS.cleared, Array.from(state.cleared).slice(-300));
  }

  function clearRoom() {
    var visible = state.items
      .map(function (item) {
        return item.id;
      })
      .filter(function (id) {
        return !state.cleared.has(id);
      });
    if (!visible.length) return;
    state.undoStack.push(new Set(state.cleared));
    visible.forEach(function (id) {
      state.cleared.add(id);
    });
    persistCleared();
    renderRoom();
  }

  function undoClear() {
    var previous = state.undoStack.pop();
    if (!previous) return;
    state.cleared = previous;
    persistCleared();
    renderRoom();
  }

  function mergeItem(item) {
    if (!item || !item.id) return;
    var index = -1;
    for (var i = 0; i < state.items.length; i += 1) {
      if (state.items[i].id === item.id) {
        index = i;
        break;
      }
    }
    if (index >= 0) state.items[index] = item;
    else state.items.push(item);
  }

  function autoGrow(textarea) {
    textarea.style.height = "auto";
    textarea.style.height = Math.min(textarea.scrollHeight, Math.round(window.innerHeight * 0.26)) + "px";
  }

  /* -------------------------------------------------------------- sending */
  async function sendDesk(event) {
    event.preventDefault();
    var text = el.deskInput.value.trim();
    if (!text || state.busy) return;
    var toPickle = el.deskTarget.value === "pickle";
    state.busy = true;
    el.deskSend.disabled = true;
    setStatus(el.deskStatus, "보내는 중…");
    try {
      var data = await api("/api/muse-chat/send", {
        method: "POST",
        body: { message: text, source: toPickle ? "pickle" : "web", meeting_turns: 1 },
      });
      el.deskInput.value = "";
      autoGrow(el.deskInput);
      mergeItem(data.item);
      renderAll();
      setStatus(
        el.deskStatus,
        toPickle ? "피클 AI에게 보냈어요 · 최대 5분 걸려요" : "메타 뮤즈에게 보냈어요 · 곧 답해요",
        "waiting"
      );
      scheduleQuickSync();
    } catch (err) {
      setStatus(el.deskStatus, err.message, "error");
    } finally {
      state.busy = false;
      el.deskSend.disabled = false;
    }
  }

  async function sendRoom(event) {
    event.preventDefault();
    var text = el.roomInput.value.trim();
    if (!text || state.busy) return;
    var meeting = state.mode === "meeting";
    state.busy = true;
    el.roomSend.disabled = true;
    setStatus(el.roomStatus, "보내는 중…");
    try {
      var data = await api("/api/muse-chat/send", {
        method: "POST",
        body: {
          message: text,
          source: meeting ? "agent-room" : "web",
          meeting_turns: meeting ? state.turns : 1,
        },
      });
      el.roomInput.value = "";
      autoGrow(el.roomInput);
      mergeItem(data.item);
      renderAll();
      setStatus(
        el.roomStatus,
        meeting ? "🤝 자동 회의 " + state.turns + "턴 시작 · 다음 답변을 기다려요" : "다음 답변을 기다려요",
        "waiting"
      );
      scheduleQuickSync();
    } catch (err) {
      setStatus(el.roomStatus, err.message, "error");
    } finally {
      state.busy = false;
      el.roomSend.disabled = false;
    }
  }

  /* ---------------------------------------------------------------- boot */
  function wireEvents() {
    el = {
      gate: $("gate"),
      gateStatus: $("gate-status"),
      configWarning: $("config-warning"),
      gsiButton: $("gsi-button"),
      app: $("app"),
      whoEmail: $("who-email"),
      signOut: $("signout"),
      tabDesk: $("tab-desk"),
      tabRoom: $("tab-room"),
      deskForm: $("desk-form"),
      deskTarget: $("desk-target"),
      deskInput: $("desk-input"),
      deskSend: $("desk-send"),
      deskStatus: $("desk-status"),
      deskList: $("desk-list"),
      deskCount: $("desk-count"),
      deskEmpty: $("desk-empty"),
      roomStream: $("room-stream"),
      roomEmpty: $("room-empty"),
      roomForm: $("room-form"),
      roomInput: $("room-input"),
      roomSend: $("room-send"),
      roomStatus: $("room-status"),
      turnPills: $("turn-pills"),
      roomClear: $("room-clear"),
      roomUndo: $("room-undo"),
    };

    el.signOut.addEventListener("click", function () {
      signOut("로그아웃했어요.");
    });
    el.deskForm.addEventListener("submit", sendDesk);
    el.roomForm.addEventListener("submit", sendRoom);

    document.querySelectorAll(".tab").forEach(function (button) {
      button.addEventListener("click", function () {
        applyTab(button.dataset.tab);
      });
    });
    document.querySelectorAll(".mode").forEach(function (button) {
      button.addEventListener("click", function () {
        applyMode(button.dataset.mode);
      });
    });
    document.querySelectorAll(".pill").forEach(function (button) {
      button.addEventListener("click", function () {
        applyTurns(Number(button.dataset.turns));
      });
    });

    el.roomClear.addEventListener("click", clearRoom);
    el.roomUndo.addEventListener("click", undoClear);

    [el.deskInput, el.roomInput].forEach(function (textarea) {
      textarea.addEventListener("input", function () {
        autoGrow(textarea);
      });
      textarea.addEventListener("keydown", function (event) {
        if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
          event.preventDefault();
          textarea.form.requestSubmit ? textarea.form.requestSubmit() : textarea.form.submit();
        }
      });
    });

    document.addEventListener("visibilitychange", function () {
      if (document.hidden) {
        stopPolling();
      } else if (state.token) {
        syncFeed();
        schedulePolling();
      }
    });
  }

  function restoreState() {
    state.token = sessionStorage.getItem(STORE_KEYS.token) || "";
    var user = readJson(STORE_KEYS.user);
    if (user && typeof user === "object") state.user = user;
    var savedTab = sessionStorage.getItem(STORE_KEYS.tab);
    if (savedTab === "room" || savedTab === "desk") state.tab = savedTab;
    var savedMode = sessionStorage.getItem(STORE_KEYS.mode);
    if (savedMode === "meeting" || savedMode === "once") state.mode = savedMode;
    var savedTurns = Number(sessionStorage.getItem(STORE_KEYS.turns));
    if ([4, 6, 8].indexOf(savedTurns) >= 0) state.turns = savedTurns;
    var cleared = readJson(STORE_KEYS.cleared);
    if (Array.isArray(cleared)) state.cleared = new Set(cleared);
  }

  async function boot() {
    wireEvents();
    restoreState();

    if (!configState().ready) {
      showGate();
      return;
    }

    if (state.token) {
      try {
        var me = await api("/api/auth/session");
        state.user = {
          email: me.email || (state.user && state.user.email) || "",
          name: me.name || (state.user && state.user.name) || "",
        };
        writeJson(STORE_KEYS.user, state.user);
        enterApp();
        return;
      } catch (err) {
        /* 401 already cleared the session; fall through to the gate */
        if (err.status === 0) {
          showGate("릴레이 서버에 연결하지 못했어요. 잠시 뒤 새로고침해 주세요.", true);
          return;
        }
      }
    }
    showGate();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
