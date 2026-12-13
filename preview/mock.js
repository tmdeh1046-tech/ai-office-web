/* 미리보기용 목(mock) — 저장소에 들어가지 않습니다. */
(function () {
  var now = Date.now();
  function iso(minutesAgo) {
    return new Date(now - minutesAgo * 60000).toISOString();
  }

  var items = [
    {
      id: "a1",
      message: "이번 주 일정 정리해 줘",
      source: "web",
      status: "done",
      reply: "이번 주는 화요일 14시 고객사 미팅, 목요일 10시 주간회의가 있어요. 금요일 오후는 비어 있으니 결산 자료 검토를 넣어 두면 좋겠습니다.",
      created_at: iso(28),
      replied_at: iso(27),
      acked: true,
      meeting_id: null,
      topic: null,
      turn_index: 1,
      max_turns: 1,
      turns_left: 0,
    },
    {
      id: "a2",
      message: "다음 주 워크숍 준비 계획을 세워 줘",
      source: "agent-room",
      status: "done",
      reply: "먼저 참석자 명단과 예산 범위를 확정하는 게 좋겠습니다. 장소 후보는 세 곳으로 좁혀 두었어요.",
      created_at: iso(22),
      replied_at: iso(21),
      acked: true,
      meeting_id: "m1",
      topic: "다음 주 워크숍 준비 계획을 세워 줘",
      turn_index: 1,
      max_turns: 4,
      turns_left: 3,
    },
    {
      id: "a3",
      message:
        "[자동 회의 2/4] 주제: 다음 주 워크숍 준비 계획을 세워 줘\n\n직전 발언(메타 뮤즈)의 답변:\n> 먼저 참석자 명단과 예산 범위를 확정하는 게 좋겠습니다.\n\n위 흐름을 이어서 2번째 발언을 남겨 주세요.",
      source: "pickle",
      status: "done",
      reply:
        "명단은 오늘 오후까지 정리해서 공유할게요. 예산은 1인당 3만 원 선으로 잡으면 장소와 다과까지 가능합니다.",
      created_at: iso(21),
      replied_at: iso(18),
      acked: true,
      meeting_id: "m1",
      topic: "다음 주 워크숍 준비 계획을 세워 줘",
      turn_index: 2,
      max_turns: 4,
      turns_left: 2,
    },
    {
      id: "a4",
      message:
        "[자동 회의 3/4] 주제: 다음 주 워크숍 준비 계획을 세워 줘\n\n직전 발언(피클 AI)의 답변:\n> 명단은 오늘 오후까지 정리해서 공유할게요.\n\n위 흐름을 이어서 3번째 발언을 남겨 주세요.",
      source: "agent-room",
      status: "pending",
      reply: null,
      created_at: iso(18),
      replied_at: null,
      acked: false,
      meeting_id: "m1",
      topic: "다음 주 워크숍 준비 계획을 세워 줘",
      turn_index: 3,
      max_turns: 4,
      turns_left: 1,
    },
    {
      id: "a5",
      message: "환율이 많이 올랐다는데 정리해 줘",
      source: "pickle",
      status: "done",
      reply: "원달러 환율은 최근 한 달간 3.8% 올랐어요. 결제 일정이 있다면 이번 주 안에 처리하는 편이 좋습니다.",
      created_at: iso(12),
      replied_at: iso(9),
      acked: true,
      meeting_id: null,
      topic: null,
      turn_index: 1,
      max_turns: 1,
      turns_left: 0,
    },
    {
      id: "a6",
      message: "내일 아침 브리핑 자료 초안 잡아 줘",
      source: "web",
      status: "pending",
      reply: null,
      created_at: iso(3),
      replied_at: null,
      acked: false,
      meeting_id: null,
      topic: null,
      turn_index: 1,
      max_turns: 1,
      turns_left: 0,
    },
  ];

  sessionStorage.setItem("ai-office.session", "mock-session-token");

  var realFetch = window.fetch ? window.fetch.bind(window) : null;

  window.fetch = function (url, init) {
    var target = String(url);
    if (target.indexOf("http://mock.local") !== 0) {
      return realFetch ? realFetch(url, init) : Promise.reject(new Error("offline"));
    }
    var path = target.replace("http://mock.local", "");
    var method = (init && init.method) || "GET";
    var body = {};
    try {
      body = init && init.body ? JSON.parse(init.body) : {};
    } catch (err) {
      body = {};
    }

    function json(payload, status) {
      return Promise.resolve(
        new Response(JSON.stringify(payload), {
          status: status || 200,
          headers: { "Content-Type": "application/json" },
        })
      );
    }

    if (path.indexOf("/api/auth/session") === 0) {
      return json({ ok: true, kind: "session", email: "baek@example.com", name: "백승도", expires_at: 0 });
    }
    if (path.indexOf("/api/agent-chat/feed") === 0) {
      var pending = items.filter(function (item) {
        return item.status === "pending";
      }).length;
      return json({
        ok: true,
        count: items.length,
        updated_at: new Date().toISOString(),
        counts: { items: items.length, pending: pending },
        items: items,
      });
    }
    if (path.indexOf("/api/muse-chat/send") === 0) {
      var meeting = Number(body.meeting_turns || 1) > 1;
      var id = "n" + Math.random().toString(16).slice(2, 8);
      var topic = String(body.message || "").split("\n")[0];
      var item = {
        id: id,
        message: meeting ? "[자동 회의 1/" + body.meeting_turns + "] 주제: " + topic + "\n\n" + body.message : body.message,
        source: meeting ? "agent-room" : body.source || "web",
        status: "pending",
        reply: null,
        created_at: new Date().toISOString(),
        replied_at: null,
        acked: false,
        meeting_id: meeting ? "m" + id : null,
        topic: meeting ? topic : null,
        turn_index: 1,
        max_turns: meeting ? Number(body.meeting_turns) : 1,
        turns_left: meeting ? Number(body.meeting_turns) - 1 : 0,
      };
      items.push(item);
      return json({ ok: true, item: item, meeting: null });
    }
    if (path.indexOf("/api/muse-chat/ack") === 0) {
      (body.ids || []).forEach(function (id) {
        items.forEach(function (item) {
          if (item.id === id) item.acked = true;
        });
      });
      return json({ ok: true, acked: body.ids || [], count: (body.ids || []).length });
    }
    return json({ ok: false, error: "not_mocked" }, 404);
  };
})();
