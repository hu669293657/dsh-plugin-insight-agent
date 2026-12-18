// 智析 · Insight Agent —— 浏览器侧插件（手写，无构建步骤）。
// 落位：
//   - 侧边栏图标 sidebar.panellist(id=insight) + 独立工作台 main[key=insight]
//   - 会话右栏标签页 sidebar.right.pane.tab（当前会话的诊断进度）
//   - 设置页 settings.section(id=insight-agent)
// 数据通道：ctx.get('connection').rpc.call('/insight', endpoint, payload)
// 样式：仅使用 --dsw-alias-* 主题变量，自动跟随深浅色。
;(window.__ModuleLoader__ = window.__ModuleLoader__ || {}).load({
  id: 'dsh-plugin-insight-agent',
  factory: function (require) {
    var module = { exports: {} }
    var exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })
    var React = require('react')
    var h = React.createElement
    var useState = React.useState
    var useEffect = React.useEffect
    var useCallback = React.useCallback
    var useMemo = React.useMemo
    var useRef = React.useRef

    var PANEL_ID = 'insight'
    var TAB_ID = 'insight-agent/case'
    var TAB_KIND = 'insight-case'
    var SETTINGS_ID = 'insight-agent'
    var NS = 'insight-agent'
    var CHANNEL = '/insight'

    var DICT = {
      zh: {
        'app.title': '智析 · Insight Agent',
        'app.tagline': '描述问题，智能分析，定位根因',
        'tab.home': '智能分析',
        'tab.progress': '诊断进度',
        'tab.skills': 'Skill 管理',
        'tab.history': '历史诊断',
        'tab.settings': '插件设置',
        'panel.title': '智析',
        'panel.empty': '当前会话还没有诊断任务。',
        'panel.noSession': '请先打开一个会话。',
        'panel.openWorkbench': '打开工作台',
        'panel.quickStart': '在当前会话开始诊断',
        'home.problem': '问题描述',
        'home.problem.placeholder': '用自然语言描述问题，例如：同一个训练任务，集群 A 单步 500ms，集群 B 单步 800ms……',
        'home.paths': '日志或数据目录',
        'home.pathPlaceholder': '文件或目录的绝对路径，例如 D:\\logs\\host',
        'home.add': '添加',
        'home.pickDir': '选择目录',
        'home.remove': '移除',
        'home.start': '开始分析',
        'home.startHint': '将打开一个新会话并填入诊断请求，确认后发送即可；无需手动选择 Skill 或安排子 Agent。',
        'home.needInput': '请先填写问题描述或添加数据路径。',
        'home.started': '已打开新会话并填入诊断请求，请在输入框确认后发送。',
        'home.noWorkspace': '当前界面无法自动打开会话，请复制下面的请求到对话中发送。',
        'home.pickUnavailable': '当前界面不支持目录选择，请直接粘贴路径。',
        'home.recent': '最近诊断记录',
        'home.noRecent': '暂无诊断记录',
        'home.skills': '已加载 Skill',
        'home.agents': '并行 Agent 上限',
        'home.active': '进行中的诊断',
        'home.fallbackTitle': '诊断请求',
        'common.loading': '加载中…',
        'common.error': '出错了',
        'common.retry': '重试',
        'common.refresh': '刷新',
        'common.none': '无',
        'common.copy': '复制',
        'common.copied': '已复制',
        'common.expand': '展开',
        'common.collapse': '收起',
        'common.enabled': '已启用',
        'common.disabled': '已禁用',
        'common.search': '搜索',
        'common.confirm': '确认',
        'common.cancel': '取消',
        'common.save': '保存',
        'common.reset': '恢复默认',
        'common.saved': '已保存',
        'common.yes': '是',
        'common.no': '否',
        'status.active': '进行中',
        'status.waiting_for_data': '等待补充数据',
        'status.concluded': '已得出结论',
        'status.ended': '已结束',
        'status.pending': '待执行',
        'status.running': '分析中',
        'status.completed': '已完成',
        'status.partial': '部分完成',
        'status.failed': '失败',
        'status.cancelled': '已取消',
        'status.timeout': '超时',
        'status.reused': '复用历史结果',
        'status.ok': '正常',
        'status.conflict': '重名冲突',
        'status.error': '加载失败',
        'progress.goal': '诊断目标',
        'progress.stage': '当前阶段',
        'progress.rounds': '轮次',
        'progress.elapsed': '已运行',
        'progress.skills': '已选择 Skill',
        'progress.agents': '子 Agent',
        'progress.evidence': '关键证据',
        'progress.missing': '需要补充的数据',
        'progress.next': '下一步计划',
        'progress.reports': '诊断报告',
        'progress.current': '正在分析',
        'progress.findings': '关键发现',
        'progress.limitations': '局限',
        'progress.files': '结果文件',
        'progress.agentId': 'Agent ID',
        'progress.duration': '用时',
        'progress.reason': '选择理由',
        'progress.noCase': '请选择一个诊断任务。',
        'progress.parallel': '最大并行',
        'missing.priority': '优先级',
        'missing.reason': '需要原因',
        'missing.hypothesis': '验证假设',
        'missing.how': '获取方式',
        'missing.alternatives': '可替代数据',
        'missing.resolved': '已处理的数据请求',
        'skills.search': '搜索 Skill',
        'skills.refresh': '重新加载内置 Skill',
        'skills.dir': '内置目录',
        'skills.inputs': '推断输入',
        'skills.heavy': '重型解析',
        'skills.parallel': '并行建议',
        'skills.errors': '加载问题',
        'skills.show': '查看详情',
        'skills.count': '内置 {total} 个（可用 {ok}，启用 {enabled}，冲突 {conflicts}，失败 {errors}）',
        'skills.diff': '重新索引结果：新增 {added}，修改 {changed}，删除 {removed}',
        'skills.source': '来源：随插件版本打包，不扫描本机 Skill 目录',
        'history.search': '搜索诊断记录',
        'history.view': '查看',
        'history.resume': '恢复诊断',
        'history.report': '查看报告',
        'history.delete': '删除',
        'history.deleteConfirm': '确认删除该诊断任务及其报告？此操作不可恢复。',
        'history.resumePrompt': '请继续诊断任务 {id}（调用 insight_analyze，case_id={id}）。',
        'history.empty': '暂无历史诊断',
        'settings.title': '智析',
        'settings.dataDir': '数据目录',
        'settings.file': '设置文件',
        'settings.source.default': '默认',
        'settings.source.plugin-config': '插件配置',
        'settings.source.user-settings': '用户设置',
        'settings.modelHint': '格式：provider/model，留空表示跟随会话',
        'settings.skillsSource': 'Skill 来源：随插件版本内置（7 个）。不读取或扫描本机 Skill 目录；更新 Skill 请升级插件。',
      },
      en: {
        'app.title': 'Insight Agent',
        'app.tagline': 'Describe the problem, get an intelligent analysis and a root cause',
        'tab.home': 'Analyze',
        'tab.progress': 'Progress',
        'tab.skills': 'Skills',
        'tab.history': 'History',
        'tab.settings': 'Settings',
        'panel.title': 'Insight',
        'panel.empty': 'No diagnosis in this session yet.',
        'panel.noSession': 'Open a session first.',
        'panel.openWorkbench': 'Open workbench',
        'panel.quickStart': 'Start in this session',
        'home.problem': 'Problem',
        'home.problem.placeholder': 'Describe the problem in plain language…',
        'home.paths': 'Logs or data directories',
        'home.pathPlaceholder': 'Absolute file or directory path',
        'home.add': 'Add',
        'home.pickDir': 'Pick directory',
        'home.remove': 'Remove',
        'home.start': 'Start analysis',
        'home.startHint': 'A new session opens with the request pre-filled; no need to pick skills or arrange subagents.',
        'home.needInput': 'Describe the problem or add a data path first.',
        'home.started': 'A new session was opened with the request pre-filled. Review and send it.',
        'home.noWorkspace': 'This UI cannot open a session automatically. Copy the request below.',
        'home.pickUnavailable': 'Directory picking is unavailable here; paste the path instead.',
        'home.recent': 'Recent diagnoses',
        'home.noRecent': 'No diagnoses yet',
        'home.skills': 'Skills loaded',
        'home.agents': 'Parallel agent limit',
        'home.active': 'Active diagnoses',
        'home.fallbackTitle': 'Diagnosis request',
        'common.loading': 'Loading…',
        'common.error': 'Something went wrong',
        'common.retry': 'Retry',
        'common.refresh': 'Refresh',
        'common.none': 'None',
        'common.copy': 'Copy',
        'common.copied': 'Copied',
        'common.expand': 'Expand',
        'common.collapse': 'Collapse',
        'common.enabled': 'Enabled',
        'common.disabled': 'Disabled',
        'common.search': 'Search',
        'common.confirm': 'Confirm',
        'common.cancel': 'Cancel',
        'common.save': 'Save',
        'common.reset': 'Reset to defaults',
        'common.saved': 'Saved',
        'common.yes': 'Yes',
        'common.no': 'No',
        'status.active': 'Active',
        'status.waiting_for_data': 'Waiting for data',
        'status.concluded': 'Concluded',
        'status.ended': 'Ended',
        'status.pending': 'Pending',
        'status.running': 'Running',
        'status.completed': 'Completed',
        'status.partial': 'Partial',
        'status.failed': 'Failed',
        'status.cancelled': 'Cancelled',
        'status.timeout': 'Timed out',
        'status.reused': 'Reused',
        'status.ok': 'OK',
        'status.conflict': 'Name conflict',
        'status.error': 'Load error',
        'progress.goal': 'Goal',
        'progress.stage': 'Stage',
        'progress.rounds': 'Rounds',
        'progress.elapsed': 'Elapsed',
        'progress.skills': 'Selected skills',
        'progress.agents': 'Subagents',
        'progress.evidence': 'Key evidence',
        'progress.missing': 'Missing data',
        'progress.next': 'Next step',
        'progress.reports': 'Reports',
        'progress.current': 'Working on',
        'progress.findings': 'Findings',
        'progress.limitations': 'Limitations',
        'progress.files': 'Output files',
        'progress.agentId': 'Agent ID',
        'progress.duration': 'Duration',
        'progress.reason': 'Reason',
        'progress.noCase': 'Select a diagnosis.',
        'progress.parallel': 'Max parallel',
        'missing.priority': 'Priority',
        'missing.reason': 'Why',
        'missing.hypothesis': 'Hypothesis',
        'missing.how': 'How to collect',
        'missing.alternatives': 'Alternatives',
        'missing.resolved': 'Resolved requests',
        'skills.search': 'Search skills',
        'skills.refresh': 'Reload bundled skills',
        'skills.dir': 'Bundled directory',
        'skills.inputs': 'Inferred inputs',
        'skills.heavy': 'Heavy parsing',
        'skills.parallel': 'Parallel',
        'skills.errors': 'Load issues',
        'skills.show': 'Details',
        'skills.count': '{total} bundled ({ok} OK, {enabled} enabled, {conflicts} conflicts, {errors} errors)',
        'skills.diff': 'Reindex: {added} added, {changed} changed, {removed} removed',
        'skills.source': 'Source: bundled with this plugin version; local skill directories are never scanned',
        'history.search': 'Search history',
        'history.view': 'View',
        'history.resume': 'Resume',
        'history.report': 'Report',
        'history.delete': 'Delete',
        'history.deleteConfirm': 'Delete this diagnosis and its reports? This cannot be undone.',
        'history.resumePrompt': 'Continue diagnosis {id} (call insight_analyze with case_id={id}).',
        'history.empty': 'No history yet',
        'settings.title': 'Insight',
        'settings.dataDir': 'Data directory',
        'settings.file': 'Settings file',
        'settings.source.default': 'default',
        'settings.source.plugin-config': 'plugin config',
        'settings.source.user-settings': 'user settings',
        'settings.modelHint': 'Format: provider/model; empty follows the session',
        'settings.skillsSource': 'Skill source: bundled with this plugin version (7 skills). Local skill directories are not read or scanned; upgrade the plugin to update skills.',
      },
    }

    var CSS = [
      '.ia-root{color:var(--dsw-alias-label-primary,#1f2329);font-size:13px;line-height:1.6;height:100%;overflow:auto;background:var(--dsw-alias-bg-base,transparent)}',
      '.ia-page{max-width:1120px;margin:0 auto;padding:20px 20px 48px}',
      '.ia-header{display:flex;flex-wrap:wrap;align-items:flex-end;gap:8px 16px;margin-bottom:14px}',
      '.ia-header h1{font-size:20px;margin:0;font-weight:600}',
      '.ia-tagline{color:var(--dsw-alias-label-secondary,#6b7785);font-size:13px}',
      '.ia-tabs{display:flex;gap:4px;border-bottom:1px solid var(--dsw-alias-border-l1,#e3e6ea);margin-bottom:16px;flex-wrap:wrap}',
      '.ia-tab{appearance:none;background:none;border:none;border-bottom:2px solid transparent;padding:8px 12px;font:inherit;color:var(--dsw-alias-label-secondary,#6b7785);cursor:pointer}',
      '.ia-tab:hover{color:var(--dsw-alias-label-primary,#1f2329)}',
      '.ia-tab[aria-selected="true"]{color:var(--dsw-alias-brand-primary,#247bbf);border-bottom-color:var(--dsw-alias-brand-primary,#247bbf);font-weight:600}',
      '.ia-card{background:var(--dsw-alias-bg-layer-1,#fff);border:1px solid var(--dsw-alias-border-l1,#e3e6ea);border-radius:var(--dsw-radius-md,8px);padding:14px;margin-bottom:12px}',
      '.ia-card>h2{font-size:14px;margin:0 0 10px;font-weight:600}',
      '.ia-card>h3{font-size:13px;margin:12px 0 6px;font-weight:600}',
      '.ia-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin-bottom:12px}',
      '.ia-kpi{background:var(--dsw-alias-bg-layer-1,#fff);border:1px solid var(--dsw-alias-border-l1,#e3e6ea);border-radius:var(--dsw-radius-md,8px);padding:10px 12px}',
      '.ia-kpi b{display:block;font-size:20px;font-weight:600}',
      '.ia-kpi span{color:var(--dsw-alias-label-secondary,#6b7785);font-size:12px}',
      '.ia-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}',
      '.ia-row+.ia-row{margin-top:8px}',
      '.ia-grow{flex:1 1 220px;min-width:0}',
      '.ia-label{display:block;font-weight:600;margin:10px 0 4px}',
      '.ia-input,.ia-textarea,.ia-select{width:100%;box-sizing:border-box;font:inherit;color:var(--dsw-alias-label-primary,#1f2329);background:var(--dsw-alias-bg-layer-1,#fff);border:1px solid var(--dsw-alias-border-l2,#d0d5db);border-radius:var(--dsw-radius-sm,6px);padding:6px 8px}',
      '.ia-textarea{min-height:96px;resize:vertical}',
      '.ia-btn{appearance:none;font:inherit;border:1px solid var(--dsw-alias-border-l2,#d0d5db);background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f2329);border-radius:var(--dsw-radius-sm,6px);padding:5px 12px;cursor:pointer}',
      '.ia-btn:hover{border-color:var(--dsw-alias-brand-primary,#247bbf)}',
      '.ia-btn:disabled{opacity:.55;cursor:not-allowed}',
      '.ia-btn-primary{background:var(--dsw-alias-brand-primary,#247bbf);border-color:var(--dsw-alias-brand-primary,#247bbf);color:#fff}',
      '.ia-btn-danger{color:var(--dsw-alias-state-error-primary,#c0362c);border-color:var(--dsw-alias-state-error-primary,#c0362c)}',
      '.ia-btn-link{background:none;border:none;color:var(--dsw-alias-link,#247bbf);padding:0;cursor:pointer;font:inherit}',
      '.ia-badge{display:inline-block;border:1px solid var(--dsw-alias-border-l2,#d0d5db);border-radius:999px;padding:0 8px;font-size:12px;line-height:18px;white-space:nowrap}',
      '.ia-badge-ok{color:var(--dsw-alias-state-success-primary,#1a7f4b);border-color:var(--dsw-alias-state-success-primary,#1a7f4b)}',
      '.ia-badge-warn{color:var(--dsw-alias-state-warn-primary,#a66a00);border-color:var(--dsw-alias-state-warn-primary,#a66a00)}',
      '.ia-badge-bad{color:var(--dsw-alias-state-error-primary,#c0362c);border-color:var(--dsw-alias-state-error-primary,#c0362c)}',
      '.ia-badge-info{color:var(--dsw-alias-brand-primary,#247bbf);border-color:var(--dsw-alias-brand-primary,#247bbf)}',
      '.ia-muted{color:var(--dsw-alias-label-secondary,#6b7785)}',
      '.ia-error{color:var(--dsw-alias-state-error-primary,#c0362c)}',
      '.ia-note{border-left:3px solid var(--dsw-alias-state-warn-primary,#a66a00);padding:6px 10px;background:var(--dsw-alias-bg-layer-2,#f6f8fa);margin:8px 0}',
      '.ia-list{list-style:none;margin:0;padding:0}',
      '.ia-list>li{padding:6px 0;border-bottom:1px solid var(--dsw-alias-border-l1,#e3e6ea)}',
      '.ia-list>li:last-child{border-bottom:none}',
      '.ia-chip{display:inline-block;border:1px solid var(--dsw-alias-border-l1,#e3e6ea);border-radius:999px;padding:1px 8px;margin:0 4px 4px 0;font-size:12px}',
      '.ia-code{font-family:var(--ds-font-family-code,ui-monospace,Consolas,monospace);font-size:12px;background:var(--dsw-alias-bg-layer-2,#f6f8fa);padding:1px 5px;border-radius:4px;word-break:break-all}',
      '.ia-agent{border:1px solid var(--dsw-alias-border-l1,#e3e6ea);border-radius:var(--dsw-radius-md,8px);padding:12px;margin-bottom:10px;background:var(--dsw-alias-bg-layer-1,#fff)}',
      '.ia-agent-head{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap}',
      '.ia-agent-head h3{margin:0;font-size:14px}',
      '.ia-bar{height:6px;border-radius:999px;background:var(--dsw-alias-bg-layer-2,#f6f8fa);overflow:hidden;margin:8px 0}',
      '.ia-bar>i{display:block;height:100%;background:var(--dsw-alias-brand-primary,#247bbf);border-radius:999px;transition:width .4s linear}',
      '.ia-table{width:100%;border-collapse:collapse;font-size:12px}',
      '.ia-table th,.ia-table td{border-bottom:1px solid var(--dsw-alias-border-l1,#e3e6ea);padding:6px 8px;text-align:left;vertical-align:top}',
      '.ia-table th{color:var(--dsw-alias-label-secondary,#6b7785);font-weight:600}',
      '.ia-panel{padding:12px;height:100%;overflow:auto;color:var(--dsw-alias-label-primary,#1f2329);font-size:13px;line-height:1.6}',
      '.ia-switch{display:inline-flex;align-items:center;gap:6px;cursor:pointer}',
      '.ia-switch input{width:14px;height:14px}',
      '.ia-kv{display:grid;grid-template-columns:max-content 1fr;gap:4px 12px}',
      '.ia-kv dt{color:var(--dsw-alias-label-secondary,#6b7785)}',
      '.ia-kv dd{margin:0;word-break:break-all}',
      '.ia-pre{white-space:pre-wrap;word-break:break-word;background:var(--dsw-alias-bg-layer-2,#f6f8fa);border-radius:6px;padding:8px;font-size:12px;max-height:240px;overflow:auto}',
    ].join('\n')

    // ------------------------------------------------------------------ 基础

    function rpc(ctx, endpoint, payload) {
      var connection = ctx.get('connection')
      if (!connection || !connection.rpc || !connection.rpc.call) return Promise.reject(new Error('当前界面未提供 connection.rpc 通道'))
      return connection.rpc.call(CHANNEL, endpoint, payload || {}).then(function (result) {
        if (!result || !result.ok) {
          var err = (result && result.error) || {}
          throw new Error((err.code ? err.code + ': ' : '') + (err.message || 'unknown error'))
        }
        return result.value
      })
    }

    function useRpc(ctx, endpoint, payload, options) {
      options = options || {}
      var interval = options.interval || 0
      var enabled = options.enabled !== false
      var key = endpoint + ':' + JSON.stringify(payload || {})
      var st = useState({ data: null, error: null, loading: enabled })
      var state = st[0]
      var setState = st[1]
      var alive = useRef(true)
      useEffect(function () {
        alive.current = true
        return function () {
          alive.current = false
        }
      }, [])
      var refresh = useCallback(function () {
        if (!enabled) return Promise.resolve()
        setState(function (s) {
          return { data: s.data, error: null, loading: true }
        })
        return rpc(ctx, endpoint, payload).then(
          function (data) {
            if (alive.current) setState({ data: data, error: null, loading: false })
          },
          function (error) {
            if (alive.current) {
              setState(function (s) {
                return { data: s.data, error: String((error && error.message) || error), loading: false }
              })
            }
          },
        )
      }, [ctx, key, enabled])
      useEffect(function () {
        refresh()
      }, [refresh])
      useEffect(function () {
        if (!interval || !enabled) return undefined
        var id = setInterval(refresh, interval)
        return function () {
          clearInterval(id)
        }
      }, [refresh, interval, enabled])
      return { data: state.data, error: state.error, loading: state.loading, refresh: refresh }
    }

    function fmtDuration(ms) {
      var n = Math.max(0, Math.round(Number(ms) || 0))
      if (n < 1000) return n + ' ms'
      var s = Math.round(n / 1000)
      if (s < 60) return s + ' s'
      var m = Math.floor(s / 60)
      return m + ' min ' + (s - m * 60) + ' s'
    }

    function fmtTime(iso) {
      if (!iso) return '—'
      return String(iso).replace('T', ' ').slice(0, 19)
    }

    function fmtBytes(bytes) {
      var n = Number(bytes) || 0
      if (n < 1024) return n + ' B'
      if (n < 1048576) return (n / 1024).toFixed(1) + ' KB'
      if (n < 1073741824) return (n / 1048576).toFixed(1) + ' MB'
      return (n / 1073741824).toFixed(2) + ' GB'
    }

    function statusTone(status) {
      if (['concluded', 'completed', 'ok'].indexOf(status) >= 0) return 'ok'
      if (['waiting_for_data', 'partial', 'pending', 'reused'].indexOf(status) >= 0) return 'warn'
      if (['failed', 'cancelled', 'timeout', 'error', 'conflict'].indexOf(status) >= 0) return 'bad'
      return 'info'
    }

    function Badge(props) {
      return h('span', { className: 'ia-badge ia-badge-' + statusTone(props.status) }, props.label || props.status)
    }

    function Loading(props) {
      return h('div', { className: 'ia-muted' }, props.t('common.loading'))
    }

    function ErrorBox(props) {
      return h(
        'div',
        { className: 'ia-note' },
        h('span', { className: 'ia-error' }, props.t('common.error') + '：' + props.error),
        props.onRetry ? h('button', { className: 'ia-btn-link', onClick: props.onRetry, style: { marginLeft: 8 } }, props.t('common.retry')) : null,
      )
    }

    function CopyButton(props) {
      var st = useState(false)
      var done = st[0]
      var setDone = st[1]
      return h(
        'button',
        {
          className: 'ia-btn-link',
          onClick: function () {
            var text = props.text
            var ok = function () {
              setDone(true)
              setTimeout(function () {
                setDone(false)
              }, 1200)
            }
            try {
              if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(ok, function () {})
              else ok()
            } catch (e) {
              /* ignore */
            }
          },
        },
        done ? props.t('common.copied') : props.t('common.copy'),
      )
    }

    function composePrompt(problem, paths) {
      var lines = ['请使用智析（insight_analyze）诊断以下问题，并在完成后告诉我结论、证据编号、子 Agent 情况与报告路径。', '', '问题：' + String(problem || '').trim()]
      if (paths && paths.length) {
        lines.push('', '数据路径：')
        paths.forEach(function (p) {
          lines.push('- ' + p)
        })
      }
      return lines.join('\n')
    }

    function Icon(props) {
      var size = props.size || 18
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 36 36', 'aria-hidden': true, style: { display: 'block' } },
        h(
          'g',
          { fill: 'none', stroke: 'currentColor', strokeWidth: 2.6, strokeLinecap: 'round' },
          h('circle', { cx: 15.5, cy: 15.5, r: 10.2 }),
          h('path', { d: 'M23.2 23.2 L31 31' }),
        ),
        h(
          'g',
          { fill: 'currentColor' },
          h('circle', { cx: 15.5, cy: 9.6, r: 2.4 }),
          h('circle', { cx: 20.4, cy: 17.9, r: 2.4 }),
          h('circle', { cx: 10.6, cy: 17.9, r: 2.4 }),
        ),
      )
    }

    // ------------------------------------------------------------------ 子 Agent 卡片

    function AgentCard(props) {
      var task = props.task
      var t = props.t
      var st = useState(false)
      var expanded = st[0]
      var setExpanded = st[1]
      var r = task.result || {}
      var activity = task.activity
      return h(
        'article',
        { className: 'ia-agent' },
        h(
          'div',
          { className: 'ia-agent-head' },
          h('h3', null, task.id + ' · ' + task.agentName),
          h(Badge, { status: task.status, label: t('status.' + task.status) }),
        ),
        h(
          'div',
          { className: 'ia-muted' },
          'Skill：' + (task.skill || '通用分析') + ' · ' + t('progress.duration') + '：' + fmtDuration(task.durationMs) + ' · ' + t('progress.agentId') + '：',
          h('span', { className: 'ia-code' }, task.childId || '—'),
        ),
        h('div', null, h('strong', null, '目标：'), task.objective),
        task.reason ? h('div', { className: 'ia-muted' }, t('progress.reason') + '：' + task.reason) : null,
        task.status === 'running'
          ? h(
              'div',
              null,
              h('div', { className: 'ia-bar', role: 'progressbar', 'aria-label': t('status.running') }, h('i', { style: { width: '40%' } })),
              h(
                'div',
                { className: 'ia-muted' },
                t('progress.current') + '：' + (activity && activity.lastTool ? activity.lastTool.name + ' ' + activity.lastTool.args : t('common.loading')),
                activity ? '（工具调用 ' + activity.toolCalls + ' 次）' : '',
              ),
            )
          : null,
        task.error ? h('div', { className: 'ia-error' }, task.error) : null,
        (r.findings && r.findings.length) || (r.output_files && r.output_files.length) || (r.limitations && r.limitations.length)
          ? h(
              'button',
              { className: 'ia-btn-link', onClick: function () { setExpanded(!expanded) }, 'aria-expanded': expanded },
              expanded ? t('common.collapse') : t('common.expand'),
            )
          : null,
        expanded
          ? h(
              'div',
              null,
              r.findings && r.findings.length
                ? h('div', null, h('strong', null, t('progress.findings')), h('ul', { className: 'ia-list' }, r.findings.map(function (f, i) { return h('li', { key: i }, String(f)) })))
                : null,
              r.confirmed_facts && r.confirmed_facts.length
                ? h('div', null, h('strong', null, '已确认事实'), h('ul', { className: 'ia-list' }, r.confirmed_facts.map(function (f, i) { return h('li', { key: i }, String(f)) })))
                : null,
              r.excluded_causes && r.excluded_causes.length
                ? h('div', null, h('strong', null, '已排除'), h('ul', { className: 'ia-list' }, r.excluded_causes.map(function (f, i) { return h('li', { key: i }, String(f)) })))
                : null,
              r.limitations && r.limitations.length
                ? h('div', null, h('strong', null, t('progress.limitations')), h('ul', { className: 'ia-list' }, r.limitations.map(function (f, i) { return h('li', { key: i }, String(f)) })))
                : null,
              r.output_files && r.output_files.length
                ? h(
                    'div',
                    null,
                    h('strong', null, t('progress.files')),
                    h('ul', { className: 'ia-list' }, r.output_files.map(function (f, i) { return h('li', { key: i }, h('span', { className: 'ia-code' }, String(f))) })),
                  )
                : null,
            )
          : null,
      )
    }

    function MissingCard(props) {
      var m = props.item
      var t = props.t
      return h(
        'div',
        { className: 'ia-note' },
        h('div', { className: 'ia-row' }, h('strong', null, m.name), h(Badge, { status: m.priority === 'P0' ? 'failed' : m.priority === 'P1' ? 'partial' : 'pending', label: m.priority })),
        m.reason ? h('div', null, t('missing.reason') + '：' + m.reason) : null,
        m.hypothesis ? h('div', null, t('missing.hypothesis') + '：' + m.hypothesis) : null,
        m.howToCollect ? h('div', null, t('missing.how') + '：' + m.howToCollect) : null,
        m.alternatives && m.alternatives.length ? h('div', { className: 'ia-muted' }, t('missing.alternatives') + '：' + m.alternatives.join('、')) : null,
      )
    }

    function CaseView(props) {
      var detail = props.detail
      var t = props.t
      var c = detail.case
      var tasks = detail.tasks || []
      var running = tasks.filter(function (x) { return x.status === 'running' })
      var done = tasks.filter(function (x) { return x.status !== 'running' && x.status !== 'pending' })
      var pending = detail.missingData.filter(function (m) { return m.status === 'requested' })
      var resolved = detail.missingData.filter(function (m) { return m.status !== 'requested' })
      var selected = []
      ;(c.rounds || []).forEach(function (r) {
        ;((r.route && r.route.selected_skills) || []).forEach(function (s) {
          if (!selected.some(function (x) { return x.name === s.name })) selected.push(s)
        })
      })
      var lastRound = (c.rounds || [])[(c.rounds || []).length - 1]
      var latestReport = (c.reportVersions || [])[(c.reportVersions || []).length - 1]
      var elapsed = Date.now() - Date.parse(c.createdAt)
      return h(
        'div',
        null,
        h(
          'div',
          { className: 'ia-card' },
          h(
            'div',
            { className: 'ia-agent-head' },
            h('h2', { style: { margin: 0 } }, c.id + ' · ' + c.title),
            h(Badge, { status: c.status, label: t('status.' + c.status) }),
          ),
          h('div', { style: { marginTop: 8 } }, h('strong', null, t('progress.goal') + '：'), c.problem),
          h(
            'dl',
            { className: 'ia-kv', style: { marginTop: 8 } },
            h('dt', null, t('progress.stage')),
            h('dd', null, (lastRound ? '第 ' + lastRound.n + ' 轮 · ' + (lastRound.outcome || '进行中') : '尚未开始') + (detail.running ? '（调度中）' : '')),
            h('dt', null, t('progress.rounds')),
            h('dd', null, String((c.rounds || []).length)),
            h('dt', null, t('progress.elapsed')),
            h('dd', null, fmtDuration(elapsed)),
            h('dt', null, t('progress.parallel')),
            h('dd', null, String(detail.parallelism ? detail.parallelism.maxConcurrent : 0) + ' / ' + (detail.capacity ? detail.capacity.configured : '—')),
          ),
        ),
        h(
          'div',
          { className: 'ia-card' },
          h('h2', null, t('progress.skills')),
          selected.length
            ? selected.map(function (s) {
                return h(
                  'div',
                  { key: s.name, style: { marginBottom: 6 } },
                  h('span', { className: 'ia-chip' }, s.name + ' · ' + (s.fit || '')),
                  h('span', { className: 'ia-muted' }, s.reason || ''),
                )
              })
            : h('div', { className: 'ia-muted' }, t('common.none')),
        ),
        h(
          'div',
          { className: 'ia-card' },
          h('h2', null, t('progress.agents') + '（' + tasks.length + '）'),
          running.length ? h('h3', null, t('status.running') + '（' + running.length + '）') : null,
          running.map(function (task) { return h(AgentCard, { key: task.id, task: task, t: t }) }),
          done.length ? h('h3', null, '已结束（' + done.length + '）') : null,
          done.map(function (task) { return h(AgentCard, { key: task.id, task: task, t: t }) }),
          !tasks.length ? h('div', { className: 'ia-muted' }, t('common.none')) : null,
        ),
        h(
          'div',
          { className: 'ia-card' },
          h('h2', null, t('progress.missing')),
          pending.length ? pending.map(function (m) { return h(MissingCard, { key: m.id, item: m, t: t }) }) : h('div', { className: 'ia-muted' }, t('common.none')),
          resolved.length
            ? h(
                'div',
                { style: { marginTop: 8 } },
                h('strong', null, t('missing.resolved')),
                h('ul', { className: 'ia-list' }, resolved.map(function (m) { return h('li', { key: m.id }, m.name + '：' + m.status + (m.resolutionNote ? '（' + m.resolutionNote + '）' : '')) })),
              )
            : null,
        ),
        h(
          'div',
          { className: 'ia-card' },
          h('h2', null, t('progress.evidence') + '（' + (detail.evidence || []).length + '）'),
          (detail.evidence || []).length
            ? h(
                'table',
                { className: 'ia-table' },
                h('thead', null, h('tr', null, h('th', null, '编号'), h('th', null, '来源'), h('th', null, '可信度'), h('th', null, '摘要'), h('th', null, '位置'))),
                h(
                  'tbody',
                  null,
                  detail.evidence.slice(-40).map(function (e) {
                    return h(
                      'tr',
                      { key: e.id },
                      h('td', null, h('strong', null, e.id)),
                      h('td', null, e.origin),
                      h('td', null, e.confidence),
                      h('td', null, e.summary + (e.metric ? ' [' + e.metric.name + '=' + e.metric.value + (e.metric.unit ? ' ' + e.metric.unit : '') + ']' : '')),
                      h('td', null, h('span', { className: 'ia-code' }, [e.source.file, e.source.location].filter(Boolean).join(':') || '—')),
                    )
                  }),
                ),
              )
            : h('div', { className: 'ia-muted' }, t('common.none')),
        ),
        h(
          'div',
          { className: 'ia-card' },
          h('h2', null, t('progress.next')),
          h('div', null, (c.conclusions && c.conclusions.summary) || t('common.none')),
          c.conclusions && c.conclusions.rootCauses && c.conclusions.rootCauses.length
            ? h(
                'ul',
                { className: 'ia-list' },
                c.conclusions.rootCauses.map(function (rc, i) {
                  return h('li', { key: i }, h(Badge, { status: rc.confidence === 'confirmed' ? 'concluded' : rc.confidence === 'likely' ? 'partial' : 'pending', label: rc.confidence }), ' ', rc.title, '（证据 ' + (rc.evidenceIds || []).join(', ') + '）')
                }),
              )
            : null,
          c.conclusions && c.conclusions.recommendations && c.conclusions.recommendations.length
            ? h('div', null, h('strong', null, '解决建议'), h('ul', { className: 'ia-list' }, c.conclusions.recommendations.map(function (x, i) { return h('li', { key: i }, String(x)) })))
            : null,
        ),
        h(
          'div',
          { className: 'ia-card' },
          h('h2', null, t('progress.reports')),
          latestReport
            ? h(
                'ul',
                { className: 'ia-list' },
                Object.keys(latestReport.latest || {}).map(function (k) {
                  var file = latestReport.latest[k]
                  return h('li', { key: k }, k + '：', h('span', { className: 'ia-code' }, file), ' ', h(CopyButton, { text: file, t: t }))
                }),
              )
            : h('div', { className: 'ia-muted' }, t('common.none')),
          h('div', { className: 'ia-muted', style: { marginTop: 6 } }, 'Case 目录：', h('span', { className: 'ia-code' }, c.dir)),
        ),
      )
    }

    // ------------------------------------------------------------------ 工作台

    function HomeTab(props) {
      var ctx = props.ctx
      var t = props.t
      var overview = useRpc(ctx, 'overview', { limit: 8 }, { interval: 5000 })
      var s = useState('')
      var problem = s[0]
      var setProblem = s[1]
      var p = useState([])
      var paths = p[0]
      var setPaths = p[1]
      var q = useState('')
      var pathInput = q[0]
      var setPathInput = q[1]
      var m = useState(null)
      var message = m[0]
      var setMessage = m[1]
      var f = useState(null)
      var fallback = f[0]
      var setFallback = f[1]

      function addPath() {
        var value = String(pathInput || '').trim()
        if (!value) return
        setPaths(function (list) { return list.indexOf(value) < 0 ? list.concat([value]) : list })
        setPathInput('')
      }
      function pickDir() {
        var ws = ctx.get('uiWorkspace')
        if (!ws || !ws.pickDirectory) {
          setMessage(t('home.pickUnavailable'))
          return
        }
        Promise.resolve(ws.pickDirectory()).then(function (dir) {
          if (dir) setPaths(function (list) { return list.indexOf(dir) < 0 ? list.concat([dir]) : list })
        }, function (error) { setMessage(String((error && error.message) || error)) })
      }
      function start() {
        if (!String(problem || '').trim() && !paths.length) {
          setMessage(t('home.needInput'))
          return
        }
        var prompt = composePrompt(problem, paths)
        var ws = ctx.get('uiWorkspace')
        if (ws && ws.startSession) {
          try {
            ws.startSession(undefined, { prompt: prompt, whenDraftExists: 'replace' })
            setMessage(t('home.started'))
            setFallback(null)
          } catch (error) {
            setMessage(String((error && error.message) || error))
            setFallback(prompt)
          }
        } else {
          setMessage(t('home.noWorkspace'))
          setFallback(prompt)
        }
      }

      var data = overview.data
      var skills = data && data.skills
      var cases = (data && data.cases) || []
      return h(
        'div',
        null,
        h(
          'div',
          { className: 'ia-kpis' },
          h('div', { className: 'ia-kpi' }, h('b', null, skills ? String(skills.ok) : '—'), h('span', null, t('home.skills'))),
          h('div', { className: 'ia-kpi' }, h('b', null, data ? String(data.capacity.configured) : '—'), h('span', null, t('home.agents'))),
          h('div', { className: 'ia-kpi' }, h('b', null, data ? String(data.activeCases) : '—'), h('span', null, t('home.active'))),
        ),
        h(
          'div',
          { className: 'ia-card' },
          h('h2', null, t('home.problem')),
          h('textarea', {
            className: 'ia-textarea',
            value: problem,
            placeholder: t('home.problem.placeholder'),
            onChange: function (e) { setProblem(e.target.value) },
            'aria-label': t('home.problem'),
          }),
          h('label', { className: 'ia-label' }, t('home.paths')),
          h(
            'div',
            { className: 'ia-row' },
            h('input', {
              className: 'ia-input ia-grow',
              value: pathInput,
              placeholder: t('home.pathPlaceholder'),
              onChange: function (e) { setPathInput(e.target.value) },
              onKeyDown: function (e) { if (e.key === 'Enter') { e.preventDefault(); addPath() } },
              'aria-label': t('home.paths'),
            }),
            h('button', { className: 'ia-btn', onClick: addPath }, t('home.add')),
            h('button', { className: 'ia-btn', onClick: pickDir }, t('home.pickDir')),
          ),
          paths.length
            ? h(
                'ul',
                { className: 'ia-list', style: { marginTop: 8 } },
                paths.map(function (p2) {
                  return h(
                    'li',
                    { key: p2, className: 'ia-row' },
                    h('span', { className: 'ia-code ia-grow' }, p2),
                    h('button', { className: 'ia-btn-link', onClick: function () { setPaths(function (list) { return list.filter(function (x) { return x !== p2 }) }) } }, t('home.remove')),
                  )
                }),
              )
            : null,
          h(
            'div',
            { className: 'ia-row', style: { marginTop: 12 } },
            h('button', { className: 'ia-btn ia-btn-primary', onClick: start }, t('home.start')),
            h('span', { className: 'ia-muted' }, t('home.startHint')),
          ),
          message ? h('div', { className: 'ia-note' }, message) : null,
          fallback
            ? h('div', null, h('strong', null, t('home.fallbackTitle')), h('pre', { className: 'ia-pre' }, fallback), h(CopyButton, { text: fallback, t: t }))
            : null,
        ),
        h(
          'div',
          { className: 'ia-card' },
          h('h2', null, t('home.recent')),
          overview.error ? h(ErrorBox, { t: t, error: overview.error, onRetry: overview.refresh }) : null,
          cases.length
            ? h(
                'ul',
                { className: 'ia-list' },
                cases.map(function (c) {
                  return h(
                    'li',
                    { key: c.id, className: 'ia-row' },
                    h(Badge, { status: c.status, label: t('status.' + c.status) }),
                    h(
                      'button',
                      { className: 'ia-btn-link ia-grow', style: { textAlign: 'left' }, onClick: function () { props.onOpenCase(c.id) } },
                      c.id + ' · ' + c.title,
                    ),
                    h('span', { className: 'ia-muted' }, fmtTime(c.updatedAt)),
                  )
                }),
              )
            : h('div', { className: 'ia-muted' }, t('home.noRecent')),
        ),
      )
    }

    function ProgressTab(props) {
      var ctx = props.ctx
      var t = props.t
      var list = useRpc(ctx, 'cases', { limit: 50 }, { interval: 8000 })
      var cases = (list.data && list.data.cases) || []
      var sel = useState(props.caseId || '')
      var selected = sel[0]
      var setSelected = sel[1]
      useEffect(function () {
        if (props.caseId) setSelected(props.caseId)
      }, [props.caseId])
      useEffect(function () {
        if (!selected && cases.length) setSelected(cases[0].id)
      }, [cases.length])
      var current = cases.find(function (c) { return c.id === selected })
      var detail = useRpc(ctx, 'case', { caseId: selected }, { interval: current && (current.status === 'active' || current.status === 'waiting_for_data') ? 2000 : 10000, enabled: !!selected })
      return h(
        'div',
        null,
        h(
          'div',
          { className: 'ia-card' },
          h(
            'div',
            { className: 'ia-row' },
            h('select', { className: 'ia-select ia-grow', value: selected || '', onChange: function (e) { setSelected(e.target.value) }, 'aria-label': t('tab.progress') }, cases.map(function (c) { return h('option', { key: c.id, value: c.id }, c.id + ' · ' + c.title + '（' + t('status.' + c.status) + '）') })),
            h('button', { className: 'ia-btn', onClick: detail.refresh }, t('common.refresh')),
          ),
          list.error ? h(ErrorBox, { t: t, error: list.error, onRetry: list.refresh }) : null,
        ),
        !selected ? h('div', { className: 'ia-muted' }, t('progress.noCase')) : null,
        detail.error ? h(ErrorBox, { t: t, error: detail.error, onRetry: detail.refresh }) : null,
        detail.loading && !detail.data ? h(Loading, { t: t }) : null,
        detail.data ? h(CaseView, { detail: detail.data, t: t }) : null,
      )
    }

    function SkillsTab(props) {
      var ctx = props.ctx
      var t = props.t
      var st = useState(0)
      var version = st[0]
      var setVersion = st[1]
      var skills = useRpc(ctx, 'skills', { action: 'list' }, {})
      var s = useState('')
      var query = s[0]
      var setQuery = s[1]
      var d = useState(null)
      var diff = d[0]
      var setDiff = d[1]
      var e = useState(null)
      var busy = e[0]
      var setBusy = e[1]
      var x = useState(null)
      var expanded = x[0]
      var setExpanded = x[1]
      var detail = useRpc(ctx, 'skills', { action: 'show', name: expanded }, { enabled: !!expanded })
      var data = skills.data
      var items = (data && data.skills) || []
      var filtered = items.filter(function (k) {
        if (!query) return true
        var q = query.toLowerCase()
        return k.name.toLowerCase().indexOf(q) >= 0 || String(k.description || '').toLowerCase().indexOf(q) >= 0
      })
      function call(action, name) {
        setBusy(name || action)
        rpc(ctx, 'skills', { action: action, name: name }).then(function (result) {
          if (result && result.diff) setDiff(result.diff)
          setVersion(version + 1)
          skills.refresh()
          setBusy(null)
        }, function (error) {
          setBusy(null)
          setDiff({ error: String((error && error.message) || error) })
        })
      }
      useEffect(function () {
        skills.refresh()
      }, [version])
      var summary = data && data.summary
      return h(
        'div',
        null,
        h(
          'div',
          { className: 'ia-card' },
          h(
            'div',
            { className: 'ia-row' },
            h('input', { className: 'ia-input ia-grow', value: query, placeholder: t('skills.search'), onChange: function (ev) { setQuery(ev.target.value) }, 'aria-label': t('skills.search') }),
            h('button', { className: 'ia-btn', onClick: function () { call('refresh') }, disabled: busy === 'refresh' }, t('skills.refresh')),
          ),
          summary ? h('div', { className: 'ia-muted', style: { marginTop: 8 } }, t('skills.count', { total: summary.total, ok: summary.ok, enabled: summary.enabled, conflicts: summary.conflicts, errors: summary.errors }), ' · ', t('skills.source')) : null,
          diff ? h('div', { className: 'ia-note' }, diff.error ? diff.error : t('skills.diff', { added: (diff.added || []).length, changed: (diff.changed || []).length, removed: (diff.removed || []).length }) + ((diff.added || []).length ? '：' + diff.added.join('、') : '')) : null,
          skills.error ? h(ErrorBox, { t: t, error: skills.error, onRetry: skills.refresh }) : null,
        ),
        skills.loading && !data ? h(Loading, { t: t }) : null,
        filtered.map(function (k) {
          var isOpen = expanded === k.name
          return h(
            'div',
            { className: 'ia-card', key: k.name },
            h(
              'div',
              { className: 'ia-agent-head' },
              h('h2', { style: { margin: 0 } }, k.name),
              h(
                'div',
                { className: 'ia-row' },
                h(Badge, { status: k.status, label: t('status.' + k.status) }),
                h(
                  'label',
                  { className: 'ia-switch' },
                  h('input', { type: 'checkbox', checked: !!k.enabled, disabled: busy === k.name || k.status !== 'ok', onChange: function (ev) { call(ev.target.checked ? 'enable' : 'disable', k.name) } }),
                  k.enabled ? t('common.enabled') : t('common.disabled'),
                ),
              ),
            ),
            h('div', { style: { marginTop: 6 } }, k.description || ''),
            h(
              'div',
              { className: 'ia-muted', style: { marginTop: 6 } },
              t('skills.dir') + '：', h('span', { className: 'ia-code' }, k.dir),
              ' · 脚本 ' + k.scripts + ' · 参考 ' + k.references + ' · 模板 ' + k.templates,
            ),
            h(
              'div',
              { className: 'ia-row', style: { marginTop: 6 } },
              (k.inputs || []).map(function (i) { return h('span', { className: 'ia-chip', key: i }, i) }),
              k.heavy ? h('span', { className: 'ia-chip' }, t('skills.heavy')) : null,
              k.parallelSafe ? h('span', { className: 'ia-chip' }, t('skills.parallel') + ': ' + k.parallelSafe) : null,
            ),
            k.errors && k.errors.length ? h('div', { className: 'ia-error' }, t('skills.errors') + '：' + k.errors.join('；')) : null,
            h(
              'button',
              { className: 'ia-btn-link', onClick: function () { setExpanded(isOpen ? null : k.name) }, 'aria-expanded': isOpen },
              isOpen ? t('common.collapse') : t('skills.show'),
            ),
            isOpen && detail.data && detail.data.skill
              ? h(
                  'div',
                  { style: { marginTop: 8 } },
                  h('div', { className: 'ia-muted' }, 'SKILL.md：', h('span', { className: 'ia-code' }, detail.data.skill.skillFile), ' · ' + fmtBytes(detail.data.skill.bytes), ' · 摘要 ', h('span', { className: 'ia-code' }, String(detail.data.skill.digest || '').slice(0, 12))),
                  detail.data.skill.files && detail.data.skill.files.pythonDeps && detail.data.skill.files.pythonDeps.length
                    ? h('div', null, 'Python 依赖：' + detail.data.skill.files.pythonDeps.map(function (dd) { return dd.path + ' → ' + (dd.packages.join(', ') || '—') }).join('；'))
                    : null,
                  detail.data.skill.inferred && detail.data.skill.inferred.externalTools && detail.data.skill.inferred.externalTools.length
                    ? h('div', null, '外部工具：' + detail.data.skill.inferred.externalTools.join('、'))
                    : null,
                  detail.data.skill.inferred && detail.data.skill.inferred.riskFlags && detail.data.skill.inferred.riskFlags.length
                    ? h('div', null, '风险标记：' + detail.data.skill.inferred.riskFlags.map(function (r) { return r.flag }).join('、'))
                    : null,
                  detail.data.sections
                    ? Object.keys(detail.data.sections).map(function (key) {
                        return h(
                          'div',
                          { key: key },
                          h('strong', null, key),
                          detail.data.sections[key].map(function (sec, i) { return h('pre', { className: 'ia-pre', key: i }, sec.title + '\n' + sec.text) }),
                        )
                      })
                    : null,
                )
              : null,
          )
        }),
      )
    }

    function HistoryTab(props) {
      var ctx = props.ctx
      var t = props.t
      var st = useState(0)
      var version = st[0]
      var setVersion = st[1]
      var list = useRpc(ctx, 'cases', { limit: 100 }, {})
      var s = useState('')
      var query = s[0]
      var setQuery = s[1]
      var m = useState(null)
      var message = m[0]
      var setMessage = m[1]
      var cases = (list.data && list.data.cases) || []
      var filtered = cases.filter(function (c) {
        if (!query) return true
        var q = query.toLowerCase()
        return c.id.toLowerCase().indexOf(q) >= 0 || String(c.title || '').toLowerCase().indexOf(q) >= 0 || String(c.problem || '').toLowerCase().indexOf(q) >= 0
      })
      function resume(c) {
        var ws = ctx.get('uiWorkspace')
        var prompt = t('history.resumePrompt', { id: c.id })
        if (ws && ws.startSession) {
          ws.startSession(undefined, { prompt: prompt, whenDraftExists: 'replace' })
          setMessage(t('home.started'))
        } else setMessage(prompt)
      }
      function remove(c) {
        if (!window.confirm(t('history.deleteConfirm'))) return
        rpc(ctx, 'case.command', { caseId: c.id, command: 'delete', args: { confirm: true } }).then(function () {
          setVersion(version + 1)
          list.refresh()
        }, function (error) { setMessage(String((error && error.message) || error)) })
      }
      useEffect(function () {
        list.refresh()
      }, [version])
      return h(
        'div',
        null,
        h(
          'div',
          { className: 'ia-card' },
          h(
            'div',
            { className: 'ia-row' },
            h('input', { className: 'ia-input ia-grow', value: query, placeholder: t('history.search'), onChange: function (e) { setQuery(e.target.value) }, 'aria-label': t('history.search') }),
            h('button', { className: 'ia-btn', onClick: list.refresh }, t('common.refresh')),
          ),
          message ? h('div', { className: 'ia-note' }, message) : null,
          list.error ? h(ErrorBox, { t: t, error: list.error, onRetry: list.refresh }) : null,
        ),
        list.loading && !list.data ? h(Loading, { t: t }) : null,
        filtered.length
          ? h(
              'table',
              { className: 'ia-table' },
              h('thead', null, h('tr', null, h('th', null, 'Case'), h('th', null, '状态'), h('th', null, '轮次'), h('th', null, 'Skill'), h('th', null, '更新时间'), h('th', null, '操作'))),
              h(
                'tbody',
                null,
                filtered.map(function (c) {
                  return h(
                    'tr',
                    { key: c.id },
                    h('td', null, h('strong', null, c.id), h('div', { className: 'ia-muted' }, c.title)),
                    h('td', null, h(Badge, { status: c.status, label: t('status.' + c.status) })),
                    h('td', null, String(c.rounds)),
                    h('td', null, (c.skills || []).join('、') || '—'),
                    h('td', null, fmtTime(c.updatedAt)),
                    h(
                      'td',
                      null,
                      h('button', { className: 'ia-btn-link', onClick: function () { props.onOpenCase(c.id) } }, t('history.view')),
                      ' · ',
                      h('button', { className: 'ia-btn-link', onClick: function () { resume(c) } }, t('history.resume')),
                      ' · ',
                      h('button', { className: 'ia-btn-link', onClick: function () { props.onOpenCase(c.id) } }, t('history.report')),
                      ' · ',
                      h('button', { className: 'ia-btn-link ia-error', onClick: function () { remove(c) } }, t('history.delete')),
                    ),
                  )
                }),
              ),
            )
          : h('div', { className: 'ia-muted' }, t('history.empty')),
      )
    }

    function SettingsForm(props) {
      var ctx = props.ctx
      var t = props.t
      var settings = useRpc(ctx, 'settings', {}, {})
      var described = settings.data
      var st = useState({})
      var draft = st[0]
      var setDraft = st[1]
      var m = useState(null)
      var message = m[0]
      var setMessage = m[1]
      var b = useState(false)
      var busy = b[0]
      var setBusy = b[1]
      useEffect(function () {
        setDraft({})
      }, [described ? described.settingsFile : ''])
      if (!described) return settings.error ? h(ErrorBox, { t: t, error: settings.error, onRetry: settings.refresh }) : h(Loading, { t: t })

      function current(field) {
        return Object.prototype.hasOwnProperty.call(draft, field.key) ? draft[field.key] : field.value
      }
      function set(field, value) {
        setDraft(function (d) {
          var next = Object.assign({}, d)
          next[field.key] = value
          return next
        })
      }
      function save() {
        setBusy(true)
        rpc(ctx, 'settings.update', { patch: draft }).then(function (result) {
          setBusy(false)
          if (result && result.ok === false) {
            setMessage((result.errors || []).join('；'))
            return
          }
          setMessage(t('common.saved'))
          setDraft({})
          settings.refresh()
        }, function (error) {
          setBusy(false)
          setMessage(String((error && error.message) || error))
        })
      }
      function reset() {
        if (!window.confirm(t('common.reset') + '？')) return
        setBusy(true)
        rpc(ctx, 'settings.reset', {}).then(function () {
          setBusy(false)
          setDraft({})
          setMessage(t('common.saved'))
          settings.refresh()
        }, function (error) {
          setBusy(false)
          setMessage(String((error && error.message) || error))
        })
      }
      return h(
        'div',
        null,
        h(
          'div',
          { className: 'ia-card' },
          h('h2', null, t('tab.settings')),
          h('dl', { className: 'ia-kv' }, h('dt', null, t('settings.dataDir')), h('dd', null, h('span', { className: 'ia-code' }, described.dataDir)), h('dt', null, t('settings.file')), h('dd', null, h('span', { className: 'ia-code' }, described.settingsFile))),
          h('div', { className: 'ia-muted', style: { marginTop: 8 } }, t('settings.skillsSource')),
        ),
        h(
          'div',
          { className: 'ia-card' },
          described.fields.map(function (field) {
            var value = current(field)
            var id = 'ia-set-' + field.key
            var control
            if (field.type === 'boolean') {
              control = h('label', { className: 'ia-switch' }, h('input', { id: id, type: 'checkbox', checked: !!value, onChange: function (e) { set(field, e.target.checked) } }), value ? t('common.yes') : t('common.no'))
            } else if (field.type === 'number') {
              control = h('input', { id: id, className: 'ia-input', type: 'number', min: field.min, max: field.max, value: value, onChange: function (e) { set(field, Number(e.target.value)) } })
            } else if (field.type === 'string[]') {
              control = h('input', { id: id, className: 'ia-input', value: Array.isArray(value) ? value.join('; ') : String(value || ''), onChange: function (e) { set(field, String(e.target.value).split(';').map(function (x) { return x.trim() }).filter(Boolean)) } })
            } else if (field.type === 'model') {
              control = h('input', { id: id, className: 'ia-input', value: value && value.provider ? value.provider + '/' + value.model : '', placeholder: t('settings.modelHint'), onChange: function (e) {
                var parts = String(e.target.value).split('/')
                set(field, { provider: (parts[0] || '').trim(), model: parts.slice(1).join('/').trim() })
              } })
            } else if (field.options) {
              control = h('select', { id: id, className: 'ia-select', value: value, onChange: function (e) { set(field, e.target.value) } }, field.options.map(function (o) { return h('option', { key: o, value: o }, o) }))
            } else {
              control = h('input', { id: id, className: 'ia-input', value: value == null ? '' : String(value), onChange: function (e) { set(field, e.target.value) } })
            }
            return h(
              'div',
              { key: field.key, style: { marginBottom: 12 } },
              h('label', { className: 'ia-label', htmlFor: id }, field.label + '（' + field.key + '）'),
              control,
              h(
                'div',
                { className: 'ia-muted' },
                field.description || '',
                ' [', t('settings.source.' + field.source), ']',
              ),
            )
          }),
          h(
            'div',
            { className: 'ia-row' },
            h('button', { className: 'ia-btn ia-btn-primary', onClick: save, disabled: busy || !Object.keys(draft).length }, t('common.save')),
            h('button', { className: 'ia-btn', onClick: reset, disabled: busy }, t('common.reset')),
          ),
          message ? h('div', { className: 'ia-note' }, message) : null,
        ),
      )
    }

    function Workbench(props) {
      var ctx = props.ctx
      var t = props.t
      var st = useState('home')
      var tab = st[0]
      var setTab = st[1]
      var c = useState(null)
      var caseId = c[0]
      var setCaseId = c[1]
      var tabs = ['home', 'progress', 'skills', 'history', 'settings']
      function openCase(id) {
        setCaseId(id)
        setTab('progress')
      }
      var body
      if (tab === 'home') body = h(HomeTab, { ctx: ctx, t: t, onOpenCase: openCase })
      else if (tab === 'progress') body = h(ProgressTab, { ctx: ctx, t: t, caseId: caseId })
      else if (tab === 'skills') body = h(SkillsTab, { ctx: ctx, t: t })
      else if (tab === 'history') body = h(HistoryTab, { ctx: ctx, t: t, onOpenCase: openCase })
      else body = h(SettingsForm, { ctx: ctx, t: t })
      return h(
        'div',
        { className: 'ia-root' },
        h(
          'div',
          { className: 'ia-page' },
          h('header', { className: 'ia-header' }, h('h1', null, t('app.title')), h('span', { className: 'ia-tagline' }, t('app.tagline'))),
          h(
            'div',
            { className: 'ia-tabs', role: 'tablist' },
            tabs.map(function (key) {
              return h('button', { key: key, className: 'ia-tab', role: 'tab', 'aria-selected': tab === key ? 'true' : 'false', onClick: function () { setTab(key) } }, t('tab.' + key))
            }),
          ),
          h('div', { role: 'tabpanel' }, body),
        ),
      )
    }

    // ------------------------------------------------------------------ 右栏标签页（会话内）

    function CasePanel(props) {
      var ctx = props.ctx
      var t = props.t
      var sessionId = props.sessionId
      var list = useRpc(ctx, 'cases', { sessionId: sessionId, limit: 5 }, { interval: 5000, enabled: !!sessionId })
      var cases = (list.data && list.data.cases) || []
      var active = cases.find(function (c) { return c.status === 'active' || c.status === 'waiting_for_data' }) || cases[0]
      var detail = useRpc(ctx, 'case', { caseId: active && active.id }, { interval: 2000, enabled: !!active })
      var s = useState('')
      var problem = s[0]
      var setProblem = s[1]
      var m = useState(null)
      var message = m[0]
      var setMessage = m[1]
      if (!sessionId) return h('div', { className: 'ia-panel' }, h('div', { className: 'ia-muted' }, t('panel.noSession')))
      function quickStart() {
        var actions = props.inputActions
        if (!actions || !actions.setDraft || !actions.submit) {
          setMessage(t('home.noWorkspace'))
          return
        }
        actions.setDraft(composePrompt(problem, []))
        actions.submit()
        setProblem('')
      }
      return h(
        'div',
        { className: 'ia-panel ia-root' },
        h(
          'div',
          { className: 'ia-row', style: { marginBottom: 8 } },
          h('strong', null, t('app.title')),
          h('button', {
            className: 'ia-btn-link',
            onClick: function () {
              var layout = ctx.get('layout')
              if (layout && layout.selectPanel) layout.selectPanel(PANEL_ID)
            },
          }, t('panel.openWorkbench')),
        ),
        list.error ? h(ErrorBox, { t: t, error: list.error, onRetry: list.refresh }) : null,
        active
          ? h(
              'div',
              null,
              detail.error ? h(ErrorBox, { t: t, error: detail.error, onRetry: detail.refresh }) : null,
              detail.data
                ? h(
                    'div',
                    null,
                    h(
                      'div',
                      { className: 'ia-card' },
                      h('div', { className: 'ia-agent-head' }, h('strong', null, detail.data.case.id), h(Badge, { status: detail.data.case.status, label: t('status.' + detail.data.case.status) })),
                      h('div', { className: 'ia-muted' }, detail.data.case.title),
                      h('div', { style: { marginTop: 6 } }, (detail.data.case.conclusions && detail.data.case.conclusions.summary) || detail.data.case.problem),
                    ),
                    (detail.data.tasks || []).map(function (task) { return h(AgentCard, { key: task.id, task: task, t: t }) }),
                    detail.data.missingData.filter(function (x) { return x.status === 'requested' }).map(function (x) { return h(MissingCard, { key: x.id, item: x, t: t }) }),
                  )
              : h(Loading, { t: t }),
            )
          : h(
              'div',
              null,
              h('div', { className: 'ia-muted' }, t('panel.empty')),
              h('textarea', { className: 'ia-textarea', value: problem, placeholder: t('home.problem.placeholder'), onChange: function (e) { setProblem(e.target.value) }, 'aria-label': t('home.problem'), style: { marginTop: 8 } }),
              h('button', { className: 'ia-btn ia-btn-primary', style: { marginTop: 8 }, onClick: quickStart, disabled: !String(problem || '').trim() }, t('panel.quickStart')),
              message ? h('div', { className: 'ia-note' }, message) : null,
            ),
      )
    }

    // ------------------------------------------------------------------ apply

    function apply(ctx) {
      var slots = ctx.get('slots')
      var locale = ctx.get('locale')
      if (!slots) return
      if (locale && locale.register) {
        ctx.effect(function () {
          return locale.register(NS, DICT)
        }, 'insight-agent: dictionaries')
      }
      var t = locale && locale.bind ? locale.bind(NS) : function (key) { return key }
      ctx.effect(function () {
        var el = document.createElement('style')
        el.setAttribute('data-insight-agent', '')
        el.textContent = CSS
        document.head.appendChild(el)
        return function () {
          el.remove()
        }
      }, 'insight-agent: styles')

      // 侧边栏入口 + 独立工作台
      slots.inject('sidebar.panellist', function () {
        return slots.register({ name: 'sidebar.panellist', id: PANEL_ID, order: 30, label: function () { return t('panel.title') } }, function (props) {
          return h('span', { style: { color: props.active ? 'var(--dsw-alias-brand-primary, #247bbf)' : 'currentColor' } }, h(Icon, { size: props.size || 18 }))
        })
      })
      slots.inject('main', function () {
        return slots.register({ name: 'main', key: PANEL_ID }, function () {
          return h(Workbench, { ctx: ctx, t: t })
        })
      })

      // 会话右栏标签页：当前会话的诊断进度
      var tabs = ctx.get('sidebarRightTabs')
      if (tabs && tabs.register) {
        ctx.effect(function () {
          return tabs.register({ id: TAB_ID, kind: TAB_KIND, title: function () { return t('panel.title') } })
        }, 'insight-agent: right tab type')
        slots.inject('sidebar.right.pane.tab', function () {
          return slots.register({ name: 'sidebar.right.pane.tab', key: TAB_ID }, function (props) {
            return h(CasePanel, { ctx: ctx, t: t, sessionId: props.sessionId, inputActions: props.inputActions })
          })
        })
        slots.inject('sidebar.right.pane.tab.title', function () {
          return slots.register({ name: 'sidebar.right.pane.tab.title', key: TAB_ID }, function () {
            return h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 4 } }, h(Icon, { size: 14 }), t('panel.title'))
          })
        })
      }

      // 设置页
      slots.inject('settings.section', function () {
        return slots.register({ name: 'settings.section', id: SETTINGS_ID, order: 60, label: function () { return t('settings.title') } }, function () {
          return h('div', { className: 'ia-root' }, h('div', { className: 'ia-page' }, h(SettingsForm, { ctx: ctx, t: t })))
        })
      })
      slots.inject('settings.section.icon', function () {
        return slots.register({ name: 'settings.section.icon', id: SETTINGS_ID }, function (props) {
          return h('span', { style: { color: props.active ? 'var(--dsw-alias-brand-primary, #247bbf)' : 'currentColor' } }, h(Icon, { size: props.size || 16 }))
        })
      })
    }

    module.exports = { name: 'dsh-plugin-insight-agent', inject: ['slots'], apply: apply }
    return module.exports
  },
})
