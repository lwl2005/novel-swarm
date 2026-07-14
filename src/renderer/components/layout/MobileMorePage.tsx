import { useState } from 'react'
import { formatAppVersion } from '@shared/app-version'
import { useAppStore } from '../../stores/appStore'
import {
  armFilePickGuard,
  ingestBrowserFiles,
  releaseFilePickGuard,
  snapshotFileList
} from '../../mobile/pickFile'

type MoreRow = {
  label: string
  desc: string
  disabled?: boolean
  /** 真 input 多选：同步手势 → Capacitor onShowFileChooser */
  filePick?: 'single' | 'multiple'
  onClick?: () => void
  onFiles?: (files: FileList | File[] | null) => void | Promise<void>
}

/** 手机「更多」：设置与扩展 + 导入导出快捷入口 */
export function MobileMorePage() {
  const project = useAppStore((s) => s.project)
  const openProject = useAppStore((s) => s.openProject)
  const setPage = useAppStore((s) => s.setPage)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)

  const onMultiImport = async (files: FileList | File[] | null) => {
    setBusy(true)
    setMsg('正在读取所选文件…')
    try {
      const key = await ingestBrowserFiles(files)
      if (!key) {
        setMsg('未读到文本。请多选 .txt/.md。')
        return
      }
      await openProject(key)
      setMsg('已从文件导入并打开')
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e))
    } finally {
      releaseFilePickGuard(600)
      setBusy(false)
    }
  }

  const rows: MoreRow[] = [
    {
      label: '设置',
      desc: 'API / 模型 / 门禁',
      onClick: () => setPage('settings')
    },
    {
      label: '上传小说（选文件）',
      desc: '拆章写入当前书 chapters/',
      onClick: () => {
        // 与顶栏共用：派发自定义事件，由 TopBar 打开上传弹窗
        window.dispatchEvent(new CustomEvent('xxs-open-novel-import'))
      }
    },
    {
      label: '多选文件导入成书',
      desc: '多选 .txt/.md 合并为多章并打开（手机多不支持真文件夹）',
      filePick: 'multiple',
      onFiles: (files) => void onMultiImport(files)
    },
    {
      label: '导出小说',
      desc: project ? '分享 / 保存到文档' : '请先打开一本书',
      disabled: !project,
      onClick: () => {
        if (!project) return
        window.dispatchEvent(new CustomEvent('xxs-export-book'))
      }
    },
    {
      label: '族谱',
      desc: '人物关系与图谱',
      disabled: !project,
      onClick: () => project && setPage('genealogy')
    },
    {
      label: '技能',
      desc: 'Skills 库与调用',
      disabled: !project,
      onClick: () => project && setPage('skills')
    },
    {
      label: '热梗',
      desc: '口语梗库与选用',
      disabled: !project,
      onClick: () => project && setPage('memes')
    }
  ]

  return (
    <div className="min-h-0 flex-1 overflow-auto bg-ink-950 px-4 py-5 pb-8">
      <h1 className="text-[18px] font-semibold text-ink-50">更多</h1>
      <p className="mt-1 text-[12px] text-ink-400">
        设置、导入导出与扩展页 · 版本 {formatAppVersion()}
      </p>
      {msg && (
        <p className="mt-3 whitespace-pre-wrap rounded-lg border border-paper-line bg-paper px-3 py-2 text-[12px] text-ink-200">
          {msg}
        </p>
      )}
      <div className="mt-4 space-y-2">
        {rows.map((r) =>
          r.filePick ? (
            <label
              key={r.label}
              className={`relative flex min-h-12 w-full cursor-pointer items-center justify-between overflow-hidden rounded-xl border border-paper-line bg-paper px-4 py-3.5 text-left ${
                r.disabled || busy ? 'pointer-events-none opacity-40' : ''
              }`}
            >
              <div>
                <div className="text-[14px] font-medium text-ink-50">{r.label}</div>
                <div className="mt-0.5 text-[11px] text-ink-400">{r.desc}</div>
              </div>
              <span className="text-ink-400">›</span>
              <input
                type="file"
                className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                accept=".txt,.md,.text,.markdown,text/plain,text/markdown,application/octet-stream,*/*"
                multiple={r.filePick === 'multiple'}
                disabled={r.disabled || busy}
                onClick={() => armFilePickGuard()}
                onChange={(e) => {
                  const files = snapshotFileList(e.target.files)
                  e.target.value = ''
                  if (!files.length) {
                    releaseFilePickGuard(400)
                    return
                  }
                  void r.onFiles?.(files)
                }}
              />
            </label>
          ) : (
            <button
              key={r.label}
              type="button"
              disabled={r.disabled || busy}
              className="flex min-h-12 w-full items-center justify-between rounded-xl border border-paper-line bg-paper px-4 py-3.5 text-left disabled:opacity-40"
              onClick={r.onClick}
            >
              <div>
                <div className="text-[14px] font-medium text-ink-50">{r.label}</div>
                <div className="mt-0.5 text-[11px] text-ink-400">{r.desc}</div>
              </div>
              <span className="text-ink-400">›</span>
            </button>
          )
        )}
      </div>
      {!project && (
        <p className="mt-4 text-[12px] leading-relaxed text-ink-400">
          打开一本书后可使用导出、族谱、技能、热梗。无书时可先「开书」或「文件夹导入」。
        </p>
      )}
      <p className="mt-6 text-center text-[11px] tabular-nums text-ink-500">
        小说台 {formatAppVersion()}
        <br />
        覆盖安装后看此处是否变新；安装包文件名也带版本号
      </p>
    </div>
  )
}