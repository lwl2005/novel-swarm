/** IPC channel names — keep main/preload/renderer in sync */
export const IPC = {
  // project
  PROJECT_CREATE: 'project:create',
  PROJECT_CREATE_FROM_BRIEF: 'project:createFromBrief',
  /** 开书抽卡：拆解本地小说/文件夹 → 多张卡片（兼容：默认选章后分析） */
  PROJECT_SEED_DECK: 'project:seedDeck',
  /** 开书：仅建章目录，不调 LLM */
  PROJECT_SEED_INDEX: 'project:seedIndex',
  /** 开书：对勾选章节抽样拆书 + 抽卡 */
  PROJECT_SEED_ANALYZE: 'project:seedAnalyze',
  /** 选中卡片 → 创建新书项目 */
  PROJECT_CREATE_FROM_CARD: 'project:createFromCard',
  PROJECT_OPEN: 'project:open',
  PROJECT_CLOSE: 'project:close',
  PROJECT_GET: 'project:get',
  PROJECT_TREE: 'project:tree',
  PROJECT_READ_FILE: 'project:readFile',
  PROJECT_WRITE_FILE: 'project:writeFile',
  PROJECT_LIST_RECENT: 'project:listRecent',
  /** 书架：novels 根 + 最近 */
  PROJECT_LIST_NOVELS: 'project:listNovels',
  /** 删除整本小说目录 */
  PROJECT_DELETE_NOVEL: 'project:deleteNovel',
  PROJECT_IMPORT_REFERENCE: 'project:importReference',
  /** 上传/拖入小说正文 → 拆章写入 chapters/ */
  PROJECT_IMPORT_NOVEL: 'project:importNovel',
  PROJECT_EXPORT_BOOK: 'project:exportBook',
  PROJECT_EXPORT_VOLUMES: 'project:exportVolumes',
  PROJECT_BACKUP: 'project:backup',
  PROJECT_EXPORT_PACKAGE: 'project:exportPackage',
  PROJECT_IMPORT_PACKAGE: 'project:importPackage',
  PROJECT_OPEN_IN_FOLDER: 'project:openInFolder',

  // config / LLM
  CONFIG_GET: 'config:get',
  CONFIG_SET: 'config:set',
  CONFIG_TEST: 'config:test',
  /** 拉取 Provider 的 /models 列表，用于「自动获取模型」下拉 */
  CONFIG_LIST_MODELS: 'config:listModels',
  /** 粘贴 URL+Key → 自动探测可用 base、选模型、可选探活 */
  CONFIG_PROBE_ENDPOINT: 'config:probeEndpoint',

  // agent chat
  AGENT_LIST_SESSIONS: 'agent:listSessions',
  AGENT_CREATE_SESSION: 'agent:createSession',
  AGENT_GET_SESSION: 'agent:getSession',
  AGENT_DELETE_SESSION: 'agent:deleteSession',
  /** content + 可选 @ 注入的项目相对路径 */
  AGENT_SEND: 'agent:send',
  AGENT_CANCEL: 'agent:cancel',
  AGENT_EVENT: 'agent:event',

  // book runner control bar
  BOOK_STATUS: 'book:status',
  BOOK_START: 'book:start',
  BOOK_PAUSE: 'book:pause',
  BOOK_RESUME: 'book:resume',
  BOOK_STOP: 'book:stop',

  // skills library UI
  SKILLS_LIST: 'skills:list',
  SKILLS_GET: 'skills:get',
  SKILLS_CREATE: 'skills:create',
  SKILLS_UPDATE: 'skills:update',
  SKILLS_EVOLVE: 'skills:evolve',
  SKILLS_RATE: 'skills:rate',
  SKILLS_ROLLBACK: 'skills:rollback',
  SKILLS_UPGRADE_STALE: 'skills:upgradeStale',
  SKILLS_HISTORY: 'skills:history',
  SKILLS_DUPLICATE: 'skills:duplicate',
  SKILLS_EXPORT_PACK: 'skills:exportPack',
  SKILLS_IMPORT_PACK: 'skills:importPack',
  SKILLS_SET_STATUS: 'skills:setStatus',

  // 热梗库（state/meme_bank.yaml）
  MEME_LIST: 'meme:list',
  MEME_FETCH: 'meme:fetch',
  MEME_ADD: 'meme:add',
  MEME_UPDATE: 'meme:update',
  MEME_REMOVE: 'meme:remove',
  MEME_REMOVE_MANY: 'meme:removeMany',
  MEME_PICK: 'meme:pick',

  // misc
  DIALOG_OPEN_DIR: 'dialog:openDir',
  DIALOG_SAVE_DIR: 'dialog:saveDir',
  DIALOG_OPEN_FILE: 'dialog:openFile'
} as const

export type IpcChannel = (typeof IPC)[keyof typeof IPC]