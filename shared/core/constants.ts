/**
 * 桌面 / 手机共享的运行时常量。
 * 避免 main 与 mobile/api.ts 各自硬编码魔法数字，导致语义漂移。
 */

/** 生产 fetch 默认超时（ms）。testConnection 探活更短，见 LLM_TEST_TIMEOUT_MS。 */
export const DEFAULT_FETCH_TIMEOUT_MS = 30_000

/** LLM 探活超时（ms）—— testConnection 专用，短于生产。 */
export const LLM_TEST_TIMEOUT_MS = 15_000

/** 手机 Agent 单轮工具循环最大步数（读 premise + 列章 + 写草稿 + commit + repair）。 */
export const MAX_AGENT_STEPS = 16

/** 手机连写单轮等待上限（ms）—— 超过则标失败并暂停，不静默 resolve。 */
export const BOOK_TURN_WAIT_MS = 180_000

/** 手机连写轮询 tick 间隔（ms）。 */
export const BOOK_POLL_TICK_MS = 400

/** 桌面 runBookLoop 单次调用的墙钟上限（ms）—— 防死循环 / LLM 卡死不返回。
 *  默认 30min：远大于单 agent run（15min），但小于"无限等待"。超时则 pause 并落盘原因。 */
export const BOOK_LOOP_WALL_MS = 30 * 60 * 1000

/** 桌面 Agent 单次 run 超时（ms）。 */
export const DEFAULT_RUN_TIMEOUT_MS = 15 * 60 * 1000

/** 桌面 Agent 并发上限。 */
export const MAX_CONCURRENCY = 8

/** 提及文件单文件最大字符。 */
export const MENTION_FILE_MAX_CHARS = 24_000

/** 提及文件总最大字符。 */
export const MENTION_TOTAL_MAX_CHARS = 80_000

/** 手机 LLM 生产调用超时（ms）—— runAgentTurn 每步 fetch。 */
export const MOBILE_AGENT_FETCH_TIMEOUT_MS = 60_000

/** 手机 LLM 非流式单次调用超时（ms）—— chatJsonOnce / seedAnalyze。 */
export const MOBILE_JSON_FETCH_TIMEOUT_MS = 30_000