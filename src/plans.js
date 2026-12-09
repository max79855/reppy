// 单动作库 + 目标驱动的训练参数（减脂 / 增肌）
// 纯数据 + 纯函数，方便单测。

export const GOALS = {
  fat: {
    id: "fat", label: "减脂", short: "轻哑铃·多组数",
    sets: 4, repsRange: [15, 20], reps: 15, restS: 30,
    hint: "减脂：选轻哑铃、多组数，节奏连贯别停",
    coachHint: "用户当前目标为减脂，请提示其选用较轻哑铃、以高组数与连贯节奏维持燃脂心率",
  },
  muscle: {
    id: "muscle", label: "增肌", short: "重哑铃·慢离心",
    sets: 4, repsRange: [8, 12], reps: 10, restS: 60,
    hint: "增肌：选重哑铃、慢离心，下放控 3–4 秒",
    coachHint: "用户当前目标为增肌，请提示其选用较重哑铃、严格控制 3–4 秒慢离心发力",
  },
};

export const DEFAULT_GOAL = "muscle";

export const PARTS = [
  { id: "all", label: "全部" },
  { id: "upper", label: "上肢" },
  { id: "lower", label: "下肢" },
  { id: "core", label: "核心" },
];

export const EXERCISES = [
  { id: "dumbbell_squat", cn: "哑铃深蹲", part: "lower", muscles: ["股四头肌", "臀大肌", "核心"] , cueAudio: "/audio/cue_dumbbell_squat.mp3", demo: { image: "/demos/images/dumbbell_squat.webp", video: "/demos/videos/dumbbell_squat.mp4" } },
  { id: "deadlift_pull", cn: "硬拉 + 提拉", part: "lower", muscles: ["腘绳肌", "臀大肌", "背阔肌"] , cueAudio: "/audio/cue_deadlift_pull.mp3", demo: { image: "/demos/images/deadlift_pull.webp", video: "/demos/videos/deadlift_pull.mp4" } },
  { id: "curtsy_lunge", cn: "屈膝礼弓步", part: "lower", muscles: ["臀中肌", "股四头肌"] , cueAudio: "/audio/cue_curtsy_lunge.mp3", demo: { image: "/demos/images/curtsy_lunge.webp", video: "/demos/videos/curtsy_lunge.mp4" } },
  { id: "reverse_lunge_raise", cn: "后弓步抬举", part: "lower", muscles: ["臀大肌", "股四头肌", "三角肌"] , cueAudio: "/audio/cue_reverse_lunge_raise.mp3", demo: { image: "/demos/images/reverse_lunge_raise.webp", video: "/demos/videos/reverse_lunge_raise.mp4" } },
  { id: "bent_over_row", cn: "俯身划船", part: "upper", muscles: ["背阔肌", "菱形肌", "三角肌后束"] , cueAudio: "/audio/cue_bent_over_row.mp3", demo: { image: "/demos/images/bent_over_row.webp", video: "/demos/videos/bent_over_row.mp4" } },
  { id: "floor_press", cn: "哑铃地面卧推", part: "upper", muscles: ["胸大肌", "肱三头肌"] , cueAudio: "/audio/cue_floor_press.mp3", demo: { image: "/demos/images/floor_press.webp", video: "/demos/videos/floor_press.mp4" } },
  { id: "lateral_raise", cn: "侧平举", part: "upper", muscles: ["三角肌中束"] , cueAudio: "/audio/cue_lateral_raise.mp3", demo: { image: "/demos/images/lateral_raise.webp", video: "/demos/videos/lateral_raise.mp4" } },
  { id: "curl_press", cn: "弯举推肩", part: "upper", muscles: ["肱二头肌", "三角肌", "肱三头肌"] , cueAudio: "/audio/cue_curl_press.mp3", demo: { image: "/demos/images/curl_press.webp", video: "/demos/videos/curl_press.mp4" } },
  { id: "russian_twist", cn: "俄罗斯旋转", part: "core", muscles: ["腹斜肌", "腹直肌"] , cueAudio: "/audio/cue_russian_twist.mp3", demo: { image: "/demos/images/russian_twist.webp", video: "/demos/videos/russian_twist.mp4" } },
  { id: "high_knee_press", cn: "高抬腿肩推", part: "core", muscles: ["髋屈肌", "核心", "三角肌"] , cueAudio: "/audio/cue_high_knee_press.mp3", demo: { image: "/demos/images/high_knee_press.webp", video: "/demos/videos/high_knee_press.mp4" } },
];

export function getExercise(id) {
  return EXERCISES.find((e) => e.id === id) || null;
}

export function exercisesByPart(part) {
  if (!part || part === "all") return EXERCISES;
  return EXERCISES.filter((e) => e.part === part);
}

export function goalParams(goal) {
  return GOALS[goal] || GOALS[DEFAULT_GOAL];
}

/** 单个动作在当前目标下的参数 + 卡片摘要 */
export function paramsFor(exerciseId, goal, override = {}) {
  const ex = getExercise(exerciseId);
  if (!ex) return null;
  const g = goalParams(goal);
  const sets = override.sets || g.sets;
  const reps = override.reps || g.reps;
  const restS = override.restS || g.restS;
  return {
    id: ex.id, cn: ex.cn, part: ex.part, muscles: ex.muscles,
    goal: g.id, goalLabel: g.label,
    sets, reps, repsRange: g.repsRange, restS,
    label: `${sets} 组 × ${reps} 次 · 歇 ${restS}s`,
    goalHint: g.hint,
    coachHint: g.coachHint,
  };
}

/** 单动作会话：N 组，每组 reps 次 */
export function buildSession(exerciseId, goal, override = {}) {
  const p = paramsFor(exerciseId, goal, override);
  if (!p) return null;
  const blocks = [];
  for (let s = 0; s < p.sets; s++) {
    blocks.push({ exId: exerciseId, reps: p.reps, setIndex: s + 1, setTotal: p.sets, restS: p.restS });
  }
  return { exerciseId, title: p.cn, muscles: p.muscles, blocks, reps: p.reps, sets: p.sets, restS: p.restS };
}

export function estimateSeconds(exerciseId, goal, override = {}) {
  const s = buildSession(exerciseId, goal, override);
  if (!s) return 0;
  return s.blocks.length * s.reps * 3 + Math.max(0, s.blocks.length - 1) * s.restS;
}
