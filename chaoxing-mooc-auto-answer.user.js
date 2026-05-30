// ==UserScript==
// @name         超星 MOOC 自动答题助手
// @namespace    http://tampermonkey.net/
// @version      1.0.0
// @description  使用 DeepSeek API 自动回答超星 MOOC 题目
// @author       xuanyuan
// @license      MIT
// @match        https://mooc1.chaoxing.com/mycourse/studentstudy*
// @connect      api.deepseek.com
// @grant        GM_xmlhttpRequest
// @grant        GM_setValue
// @grant        GM_getValue
// @run-at       document-end
// @noframes
// ==/UserScript==

(async function() {
  'use strict';

  // ==================== 常量定义 ====================

  const QUESTION_TYPE_MAP = {
    0: '单选题',
    1: '多选题',
    2: '填空题',
    3: '判断题',
    4: '简答题',
    5: '名词解释',
    6: '论述题',
    9: '分录题',
    11: '连线题',
    14: '完型填空',
    15: '阅读理解',
    16: '综合题',
    17: '程序题',
  };

  const QuestionType = Object.freeze({
    SINGLE_CHOICE: 0,
    MULTI_CHOICE: 1,
    FILL_BLANK: 2,
    TRUE_FALSE: 3,
    SHORT_ANSWER: 4,
    READING_COMP: 15,
  });

  const DEEPSEEK_API_URL = 'https://api.deepseek.com/chat/completions';

  // ==================== 日志面板 ====================

  let logEl, apiInput, questionGrid;
  let appState = {
    running: false,
    questions: [],
    answeredSet: new Set(),
    totalCount: 0,
  };

  function log(level, ...args) {
    const msg = args.join(' ');
    const prefix = '[超星助手] ';
    console[level](prefix + msg);
    if (logEl) {
      const line = document.createElement('div');
      line.className = `cx-log-line cx-log-${level}`;
      line.style.cssText =
        'font-family:monospace;font-size:12px;line-height:1.5;' +
        'padding:1px 0;word-break:break-all;' +
        (level === 'error' ? 'color:#f38ba8;' :
         level === 'warn'  ? 'color:#fab387;' :
         level === 'log'   ? 'color:#a6e3a1;' :
                             'color:#cdd6f4;');
      line.textContent = prefix + msg;
      logEl.appendChild(line);
      logEl.scrollTop = logEl.scrollHeight;
    }
  }

  const logger = {
    log: (...a) => log('log', ...a),
    warn: (...a) => log('warn', ...a),
    error: (...a) => log('error', ...a),
  };

  // ==================== UI 面板 ====================

  async function createPanel() {
    const panel = document.createElement('div');
    panel.id = 'cx-auto-panel';
    panel.style.cssText =
      'position:fixed;top:60px;right:16px;z-index:100000;' +
      'width:360px;max-height:500px;' +
      'background:#1e1e2e;color:#cdd6f4;' +
      'border-radius:8px;font-size:13px;' +
      'box-shadow:0 4px 24px rgba(0,0,0,0.4);' +
      'display:flex;flex-direction:column;overflow:hidden;';

    // 标题栏
    const titleBar = document.createElement('div');
    titleBar.style.cssText =
      'display:flex;align-items:center;justify-content:space-between;' +
      'padding:8px 12px;background:#313244;cursor:move;user-select:none;' +
      'border-radius:8px 8px 0 0;flex-shrink:0;';
    titleBar.innerHTML = '<span style="font-weight:bold;">超星助手 控制台</span>';

    // 选项卡导航
    const tabNav = document.createElement('div');
    tabNav.style.cssText =
      'display:flex;border-bottom:1px solid #45475a;flex-shrink:0;';

    function makeTab(label, active) {
      const t = document.createElement('div');
      t.textContent = label;
      t.style.cssText =
        'flex:1;text-align:center;padding:8px 0;cursor:pointer;user-select:none;font-size:13px;';
      if (active) {
        t.style.color = '#89b4fa';
        t.style.borderBottom = '2px solid #89b4fa';
      } else {
        t.style.color = '#a6adc8';
      }
      return t;
    }

    const questionTab = makeTab('答题卡', true);
    const logTab = makeTab('日志', false);
    const settingsTab = makeTab('设置', false);
    tabNav.appendChild(questionTab);
    tabNav.appendChild(logTab);
    tabNav.appendChild(settingsTab);

    // ---- 答题卡页面 ----
    const questionPage = document.createElement('div');
    questionPage.style.cssText = 'padding:12px;flex:1;overflow-y:auto;';

    // 状态信息行
    const statusRow = document.createElement('div');
    statusRow.id = 'cx-status-row';
    statusRow.style.cssText =
      'display:flex;justify-content:space-between;margin-bottom:10px;font-size:12px;color:#a6adc8;';
    statusRow.innerHTML = '<span>已答: <b id="cx-answered-count" style="color:#a6e3a1;">0</b></span>' +
      '<span>共: <b id="cx-total-count" style="color:#89b4fa;">0</b></span>';
    questionPage.appendChild(statusRow);

    // 操作按钮
    const btnRow = document.createElement('div');
    btnRow.style.cssText = 'display:flex;gap:8px;margin-bottom:10px;';
    const startBtn = document.createElement('button');
    startBtn.textContent = '启动答题';
    startBtn.style.cssText =
      'flex:1;padding:6px 0;border:none;border-radius:4px;' +
      'background:#2563eb;color:#fff;font-size:14px;font-weight:bold;cursor:pointer;';
    const detectBtn = document.createElement('button');
    detectBtn.textContent = '检测题目';
    detectBtn.style.cssText =
      'flex:1;padding:6px 0;border:none;border-radius:4px;' +
      'background:#45475a;color:#cdd6f4;font-size:14px;cursor:pointer;';
    btnRow.appendChild(startBtn);
    btnRow.appendChild(detectBtn);
    questionPage.appendChild(btnRow);

    // 答题卡网格
    questionGrid = document.createElement('div');
    questionGrid.style.cssText =
      'display:grid;grid-template-columns:repeat(5,1fr);gap:10px;';
    questionPage.appendChild(questionGrid);

    // ---- 日志页面 ----
    const logPage = document.createElement('div');
    logPage.style.cssText = 'display:none;flex-direction:column;flex:1;min-height:0;';

    const logBtnRow = document.createElement('div');
    logBtnRow.style.cssText = 'padding:8px 12px;flex-shrink:0;';
    const clearLogBtn = document.createElement('button');
    clearLogBtn.textContent = '清空日志';
    clearLogBtn.style.cssText =
      'width:100%;padding:6px 0;border:none;border-radius:4px;' +
      'background:#45475a;color:#cdd6f4;font-size:14px;cursor:pointer;';
    clearLogBtn.addEventListener('click', () => { if (logEl) logEl.innerHTML = ''; });
    logBtnRow.appendChild(clearLogBtn);

    logEl = document.createElement('div');
    logEl.style.cssText =
      'flex:1;overflow-y:auto;padding:8px 12px;' +
      'font-family:monospace;font-size:12px;line-height:1.5;' +
      'min-height:120px;max-height:340px;';
    logPage.appendChild(logBtnRow);
    logPage.appendChild(logEl);

    // ---- 设置页面 ----
    const settingsPage = document.createElement('div');
    settingsPage.style.cssText = 'display:none;padding:12px;flex:1;';

    const apiLabel = document.createElement('div');
    apiLabel.textContent = 'DeepSeek API Key';
    apiLabel.style.cssText = 'color:#a6adc8;font-size:12px;margin-bottom:4px;';

    apiInput = document.createElement('input');
    apiInput.type = 'password';
    apiInput.placeholder = 'sk-...';
    apiInput.value = await GM_getValue('cx_deepseek_api_key', '');
    apiInput.style.cssText =
      'width:100%;padding:6px 8px;border:1px solid #45475a;border-radius:4px;' +
      'background:#313244;color:#cdd6f4;font-size:13px;outline:none;' +
      'box-sizing:border-box;';
    apiInput.addEventListener('input', () => {
      GM_setValue('cx_deepseek_api_key', apiInput.value);
    });

    // 自动答题开关
    const autoRow = document.createElement('div');
    autoRow.style.cssText =
      'display:flex;align-items:center;justify-content:space-between;margin-top:12px;';

    const autoLabel = document.createElement('span');
    autoLabel.textContent = '自动答题';
    autoLabel.style.cssText = 'color:#a6adc8;font-size:12px;';

    const autoToggle = document.createElement('label');
    autoToggle.style.cssText =
      'position:relative;display:inline-block;width:40px;height:22px;flex-shrink:0;';

    const autoCheckbox = document.createElement('input');
    autoCheckbox.type = 'checkbox';
    autoCheckbox.checked = await GM_getValue('cx_auto_answer', false);
    autoCheckbox.style.cssText = 'opacity:0;width:0;height:0;';

    const slider = document.createElement('span');
    slider.style.cssText =
      'position:absolute;cursor:pointer;top:0;left:0;right:0;bottom:0;' +
      'background:#45475a;border-radius:22px;transition:0.2s;';
    const sliderDot = document.createElement('span');
    sliderDot.style.cssText =
      'position:absolute;height:18px;width:18px;left:2px;bottom:2px;' +
      'background:#cdd6f4;border-radius:50%;transition:0.2s;';
    slider.appendChild(sliderDot);

    autoCheckbox.addEventListener('change', () => {
      GM_setValue('cx_auto_answer', autoCheckbox.checked);
      slider.style.background = autoCheckbox.checked ? '#2563eb' : '#45475a';
      sliderDot.style.left = autoCheckbox.checked ? '20px' : '2px';
    });

    if (autoCheckbox.checked) {
      slider.style.background = '#2563eb';
      sliderDot.style.left = '20px';
    }

    autoToggle.appendChild(autoCheckbox);
    autoToggle.appendChild(slider);
    autoRow.appendChild(autoLabel);
    autoRow.appendChild(autoToggle);
    settingsPage.appendChild(apiLabel);
    settingsPage.appendChild(apiInput);
    settingsPage.appendChild(autoRow);

    // 选项卡切换
    const contentArea = document.createElement('div');
    contentArea.style.cssText = 'display:flex;flex-direction:column;flex:1;min-height:0;';
    contentArea.appendChild(logPage);
    contentArea.appendChild(questionPage);
    contentArea.appendChild(settingsPage);

    const allPages = { log: logPage, question: questionPage, settings: settingsPage };
    const allTabs  = { log: logTab, question: questionTab, settings: settingsTab };

    function switchTab(active) {
      Object.values(allTabs).forEach(t => {
        t.style.color = '#a6adc8';
        t.style.borderBottom = 'none';
      });
      Object.values(allPages).forEach(p => { p.style.display = 'none'; });
      allTabs[active].style.color = '#89b4fa';
      allTabs[active].style.borderBottom = '2px solid #89b4fa';
      allPages[active].style.display = '';
    }

    logTab.addEventListener('click', () => switchTab('log'));
    questionTab.addEventListener('click', () => switchTab('question'));
    settingsTab.addEventListener('click', () => switchTab('settings'));

    panel.appendChild(titleBar);
    panel.appendChild(tabNav);
    panel.appendChild(contentArea);
    document.body.appendChild(panel);

    // 拖拽
    let dragging = false, offX, offY;
    titleBar.addEventListener('mousedown', (e) => {
      dragging = true;
      const rect = panel.getBoundingClientRect();
      offX = e.clientX - rect.left;
      offY = e.clientY - rect.top;
    });
    window.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      panel.style.left = (e.clientX - offX) + 'px';
      panel.style.top = (e.clientY - offY) + 'px';
      panel.style.right = 'auto';
    });
    window.addEventListener('mouseup', () => { dragging = false; });

    return { startBtn, detectBtn };
  }

  // ==================== 答题卡管理 ====================

  function buildAnswerSheet(total) {
    if (!questionGrid) return;
    questionGrid.innerHTML = '';
    appState.answeredSet.clear();
    appState.totalCount = total;

    for (let i = 1; i <= total; i++) {
      const cell = document.createElement('div');
      cell.style.cssText =
        'aspect-ratio:1;display:flex;align-items:center;justify-content:center;' +
        'border:2px solid #89b4fa;border-radius:8px;font-size:14px;font-weight:bold;' +
        'cursor:default;user-select:none;transition:background 0.2s;';
      cell.textContent = i;
      cell.dataset.question = i;
      cell.style.background = '#313244';
      cell.style.color = '#cdd6f4';
      questionGrid.appendChild(cell);
    }

    const answeredEl = document.getElementById('cx-answered-count');
    const totalEl = document.getElementById('cx-total-count');
    if (answeredEl) answeredEl.textContent = '0';
    if (totalEl) totalEl.textContent = String(total);

    logger.log(`答题卡已生成: ${total} 题`);
  }

  function markAnswered(index) {
    if (!index) return;
    appState.answeredSet.add(index);

    if (!questionGrid) return;
    const cell = questionGrid.querySelector(`[data-question="${index}"]`);
    if (cell) {
      cell.style.background = '#a6e3a1';
      cell.style.color = '#1e1e2e';
    }
    const answeredEl = document.getElementById('cx-answered-count');
    if (answeredEl) answeredEl.textContent = String(appState.answeredSet.size);
  }

  // ==================== Iframe 穿透 ====================

  function getCardsDocument() {
    const mainIframe = document.getElementById('iframe');
    if (!mainIframe) return null;
    try {
      return mainIframe.contentDocument || mainIframe.contentWindow.document;
    } catch (e) {
      return null;
    }
  }

  function getWorkIframe() {
    const cardsDoc = getCardsDocument();
    if (!cardsDoc) return null;

    // 查找指向 work API 的 iframe
    const iframes = cardsDoc.querySelectorAll('iframe');
    for (const iframe of iframes) {
      const src = iframe.getAttribute('src') || '';
      const dataSrc = iframe.getAttribute('_src') || '';
      if (src.includes('/mooc-ans/api/work') || dataSrc.includes('/mooc-ans/api/work') ||
          src.includes('doHomeWorkNew') || dataSrc.includes('doHomeWorkNew')) {
        return iframe;
      }
    }
    // 也检查嵌套在 cards_data 目录下的本地文件
    for (const iframe of iframes) {
      const src = iframe.getAttribute('src') || '';
      if (src.includes('index_004') || src.includes('index_002') || src.includes('index_003') ||
          src.includes('index.html') && iframe.getAttribute('jobid')) {
        return iframe;
      }
    }
    return null;
  }

  function getInnerWorkDocument() {
    const workIframe = getWorkIframe();
    if (!workIframe) return null;

    try {
      const workLoaderDoc = workIframe.contentDocument || workIframe.contentWindow.document;
      if (!workLoaderDoc) return null;

      // 直接检查是否就是题目页面
      const tiMu = workLoaderDoc.querySelector('.TiMu');
      if (tiMu) return workLoaderDoc;

      // 否则再深入一层 frame_content
      const innerFrame = workLoaderDoc.getElementById('frame_content');
      if (innerFrame) {
        try {
          const innerDoc = innerFrame.contentDocument || innerFrame.contentWindow.document;
          if (innerDoc && innerDoc.querySelector('.TiMu')) return innerDoc;
        } catch (e) { /* cross-origin */ }
      }

      // 再检查是否有其他 iframe
      const subIframes = workLoaderDoc.querySelectorAll('iframe');
      for (const sf of subIframes) {
        try {
          const subDoc = sf.contentDocument || sf.contentWindow.document;
          if (subDoc && subDoc.querySelector('.TiMu')) return subDoc;
        } catch (e) { /* skip */ }
      }

      return null;
    } catch (e) {
      return null;
    }
  }

  async function waitForWorkDocument(timeout = 20000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      const doc = getInnerWorkDocument();
      if (doc && doc.querySelector('.TiMu.newTiMu')) return doc;
      await new Promise(r => setTimeout(r, 500));
    }
    return null;
  }

  // ==================== 题目解析 ====================

  function detectQuestionType(tiMuEl) {
    const typeLabel = tiMuEl.querySelector('.newZy_TItle');
    if (typeLabel) {
      const text = typeLabel.textContent.trim();
      if (text.includes('单选题')) return QuestionType.SINGLE_CHOICE;
      if (text.includes('多选题')) return QuestionType.MULTI_CHOICE;
      if (text.includes('判断题')) return QuestionType.TRUE_FALSE;
      if (text.includes('填空题')) return QuestionType.FILL_BLANK;
      if (text.includes('简答题') || text.includes('论述题') || text.includes('名词解释')) return QuestionType.SHORT_ANSWER;
      if (text.includes('阅读理解')) return QuestionType.READING_COMP;
    }

    // 通过 hidden input 判断
    const qidEl = tiMuEl.closest('.singleQuesId');
    if (qidEl) {
      const qid = qidEl.getAttribute('data');
      const typeInput = tiMuEl.ownerDocument.querySelector(`input[name="answertype${qid}"]`);
      if (typeInput) {
        const t = parseInt(typeInput.value, 10);
        if (t === 15) return QuestionType.READING_COMP;
        return t;
      }
    }

    // 通过 data 属性判断
    const dataVal = parseInt(tiMuEl.getAttribute('data'), 10);
    if (!isNaN(dataVal)) {
      if (dataVal === 15) return QuestionType.READING_COMP;
      return dataVal;
    }

    return null;
  }

  function extractQuestionText(tiMuEl) {
    const fontLabel = tiMuEl.querySelector('.font-cxsecret.fontLabel');
    if (!fontLabel) return '';
    // 获取所有段落文字，排除 newZy_TItle
    const typeLabel = fontLabel.querySelector('.newZy_TItle');
    let clone = fontLabel.cloneNode(true);
    const cloneLabel = clone.querySelector('.newZy_TItle');
    if (cloneLabel) cloneLabel.remove();
    return clone.textContent.trim();
  }

  function extractChoiceOptions(ulEl) {
    if (!ulEl) return [];
    const options = [];
    const items = ulEl.querySelectorAll('li');
    items.forEach((li) => {
      const numSpan = li.querySelector('.num_option, .num_option_dx');
      const letter = numSpan ? numSpan.getAttribute('data') : '';
      const textEl = li.querySelector('a.after p');
      const text = textEl ? textEl.textContent.trim() : '';
      if (letter) options.push({ letter, text });
    });
    return options;
  }

  function getQuestionId(tiMuEl) {
    const qidEl = tiMuEl.closest('.singleQuesId');
    if (qidEl) return qidEl.getAttribute('data');
    return null;
  }

  function parseChoiceQuestion(tiMuEl, doc) {
    const qid = getQuestionId(tiMuEl);
    const type = detectQuestionType(tiMuEl);
    const text = extractQuestionText(tiMuEl);
    const ul = tiMuEl.querySelector('ul.Zy_ulTop');
    const options = extractChoiceOptions(ul);
    const qtype = ul ? ul.getAttribute('qtype') : null;

    return {
      id: qid,
      type: type,
      typeLabel: QUESTION_TYPE_MAP[type] || '选择题',
      text: text,
      options: options,
      qtype: qtype,
      element: tiMuEl,
      isMulti: type === QuestionType.MULTI_CHOICE || qtype === '1',
    };
  }

  function parseFillBlankQuestion(tiMuEl, doc) {
    const qid = getQuestionId(tiMuEl);
    const text = extractQuestionText(tiMuEl);
    const blankDivs = tiMuEl.querySelectorAll('.blankItemDiv');
    const blanks = blankDivs.length;

    // 收集所有 answerEditor textarea 的 name
    const editorNames = [];
    const textareas = tiMuEl.querySelectorAll('textarea[name^="answerEditor"]');
    textareas.forEach(ta => editorNames.push(ta.getAttribute('name')));

    return {
      id: qid,
      type: QuestionType.FILL_BLANK,
      typeLabel: '填空题',
      text: text,
      blanks: blanks,
      editorNames: editorNames,
      element: tiMuEl,
    };
  }

  function parseShortAnswerQuestion(tiMuEl, doc) {
    const qid = getQuestionId(tiMuEl);
    const text = extractQuestionText(tiMuEl);

    // 简答题编辑器 ID 格式: "answer" + questionId
    const editorId = 'answer' + qid;

    return {
      id: qid,
      type: QuestionType.SHORT_ANSWER,
      typeLabel: '简答题',
      text: text,
      editorId: editorId,
      element: tiMuEl,
    };
  }

  function parseReadingComprehension(tiMuEl, doc) {
    const qid = getQuestionId(tiMuEl);
    const text = extractQuestionText(tiMuEl);
    const subItems = tiMuEl.querySelectorAll('.readCompreHensionItem');
    const subQuestions = [];

    subItems.forEach((item, idx) => {
      const indexEl = item.querySelector('i.index');
      const indexText = indexEl ? indexEl.textContent.trim() : `(${idx + 1})`;

      // 判断子题类型
      let subType = QuestionType.SINGLE_CHOICE;
      if (indexText.includes('多选题')) subType = QuestionType.MULTI_CHOICE;
      else if (indexText.includes('填空题')) subType = QuestionType.FILL_BLANK;
      else if (indexText.includes('判断题')) subType = QuestionType.TRUE_FALSE;
      else if (indexText.includes('简答题')) subType = QuestionType.SHORT_ANSWER;

      // 子题 ID
      const childTypeInput = item.querySelector('input[name="readCompreHension-childType"]');
      const childIdInput = item.querySelector('input[name="readCompreHension-childId"]');
      const childId = childIdInput ? childIdInput.value : '';
      const compositeId = qid + (childId || ('sub' + idx));

      // 子题文本
      const textEl = item.querySelector('.clearfix p');
      const subText = textEl ? textEl.textContent.trim() : '';

      // 选项
      const ul = item.querySelector('ul.choice, ul.Zy_ulTop');
      const options = extractChoiceOptions(ul);
      const qtype = ul ? ul.getAttribute('qtype') : '0';

      subQuestions.push({
        id: compositeId,
        parentId: qid,
        type: subType,
        indexLabel: indexText,
        index: idx + 1,
        text: subText,
        options: options,
        qtype: qtype,
        element: item,
        isMulti: subType === QuestionType.MULTI_CHOICE || qtype === '1',
      });
    });

    return {
      id: qid,
      type: QuestionType.READING_COMP,
      typeLabel: '阅读理解',
      text: text,
      subQuestions: subQuestions,
      element: tiMuEl,
    };
  }

  function parseAllQuestions(workDoc) {
    const tiMuElements = workDoc.querySelectorAll('.TiMu.newTiMu');
    const questions = [];

    tiMuElements.forEach((tiMuEl, idx) => {
      const type = detectQuestionType(tiMuEl);
      if (type === null) return;

      let question;
      try {
        switch (type) {
          case QuestionType.SINGLE_CHOICE:
          case QuestionType.MULTI_CHOICE:
          case QuestionType.TRUE_FALSE:
            question = parseChoiceQuestion(tiMuEl, workDoc);
            break;
          case QuestionType.FILL_BLANK:
            question = parseFillBlankQuestion(tiMuEl, workDoc);
            break;
          case QuestionType.SHORT_ANSWER:
            question = parseShortAnswerQuestion(tiMuEl, workDoc);
            break;
          case QuestionType.READING_COMP:
            question = parseReadingComprehension(tiMuEl, workDoc);
            break;
          default:
            // 尝试按选择题解析
            question = parseChoiceQuestion(tiMuEl, workDoc);
        }
      } catch (e) {
        logger.error(`解析题目 ${idx + 1} 失败: ${e.message}`);
        return;
      }

      question.index = idx + 1;
      questions.push(question);
      logger.log(`题目 ${question.index}: [${question.typeLabel}] ${question.text.substring(0, 80)}...`);
    });

    return questions;
  }

  // ==================== DeepSeek API ====================

  function gmFetch(url, options) {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method: options.method || 'POST',
        url,
        headers: options.headers || {},
        data: options.body || '',
        timeout: 60000,
        onload: (resp) => {
          resolve({
            ok: resp.status >= 200 && resp.status < 300,
            status: resp.status,
            json: () => JSON.parse(resp.responseText),
            text: () => resp.responseText,
          });
        },
        onerror: (err) => reject(new Error(`网络请求失败: ${JSON.stringify(err)}`)),
        ontimeout: () => reject(new Error('请求超时')),
      });
    });
  }

  function buildBatchPrompt(questions) {
    const systemMessage =
      '你是一个专业的学习助手，请回答以下题目。\n' +
      '输出规范（严格 JSON 格式）：\n' +
      '- 单选题/判断题：{"answers": [{"index": 1, "answer": "A"}]}，判断题答案用 "A"(正确) 或 "B"(错误)\n' +
      '- 多选题：{"answers": [{"index": 1, "answer": ["A", "C"]}]}\n' +
      '- 填空题：{"answers": [{"index": 1, "answer": ["答案1", "答案2"]}]}\n' +
      '- 简答题：{"answers": [{"index": 1, "answer": "完整答案文字"}]}\n' +
      '- 阅读理解：{"answers": [{"index": 1, "answer": [{"subIndex": 1, "answer": "A"}, ...]}]}\n' +
      '- 只输出 JSON，不要任何其他文字、解释或 markdown 代码块。';

    let userMessage = '题目列表：\n\n';
    questions.forEach((q, i) => {
      userMessage += `题目 ${i + 1} [${q.typeLabel}]：${q.text}\n`;
      if (q.options && q.options.length > 0) {
        q.options.forEach(opt => {
          userMessage += `  ${opt.letter}. ${opt.text}\n`;
        });
      }
      if (q.type === QuestionType.FILL_BLANK) {
        userMessage += `  (共 ${q.blanks || 1} 个空)\n`;
      }
      if (q.type === QuestionType.READING_COMP && q.subQuestions) {
        q.subQuestions.forEach(subQ => {
          userMessage += `  ${subQ.indexLabel}: ${subQ.text}\n`;
          if (subQ.options && subQ.options.length > 0) {
            subQ.options.forEach(opt => {
              userMessage += `    ${opt.letter}. ${opt.text}\n`;
            });
          }
        });
      }
      userMessage += '\n';
    });
    userMessage += '请作答（只返回 JSON）：';

    return [
      { role: 'system', content: systemMessage },
      { role: 'user', content: userMessage },
    ];
  }

  async function callDeepSeek(messages) {
    const apiKey = apiInput?.value?.trim();
    if (!apiKey) {
      throw new Error('未设置 DeepSeek API Key，请在设置选项卡中填写');
    }

    logger.log('正在调用 DeepSeek API...');

    const response = await gmFetch(DEEPSEEK_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: 'deepseek-chat',
        messages,
        temperature: 0,
        max_tokens: 2048,
        stream: false,
      }),
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`API 请求失败 (${response.status}): ${errText}`);
    }

    const data = await response.json();
    const content = data.choices?.[0]?.message?.content || '';
    logger.log(`API 原始回复: ${content.substring(0, 200)}...`);
    return data;
  }

  function parseAIResponse(data) {
    let content = data.choices?.[0]?.message?.content?.trim() || '';
    if (!content) throw new Error('AI 返回内容为空');

    // 去掉 markdown 代码块
    let jsonMatch = content.match(/```(?:json)?\s*([\s\S]*?)```/);
    let jsonStr = jsonMatch ? jsonMatch[1].trim() : content;

    // 提取 JSON 对象
    jsonMatch = jsonStr.match(/\{[\s\S]*\}/);
    jsonStr = jsonMatch ? jsonMatch[0] : jsonStr;

    logger.log(`解析 JSON: ${jsonStr.substring(0, 200)}...`);

    const result = JSON.parse(jsonStr);
    if (!result.answers || !Array.isArray(result.answers)) {
      throw new Error(`AI 返回缺少 answers 字段: ${content}`);
    }

    return result.answers;
  }

  // ==================== 答案填写 ====================

  function fillChoiceAnswer(tiMuEl, answerLabel, isMulti) {
    const labels = Array.isArray(answerLabel) ? answerLabel : [answerLabel];
    const results = [];

    for (const label of labels) {
      // 查找对应选项 span
      const numSpan = tiMuEl.querySelector(
        `.num_option[data="${label}"], .num_option_dx[data="${label}"]`
      );
      if (!numSpan) {
        logger.warn(`未找到选项: ${label}`);
        continue;
      }

      // 找到父级 li 并点击触发 addChoice/addMultipleChoice
      const li = numSpan.closest('li');
      if (li) {
        li.click();
        results.push(label);
        logger.log(`已选择: ${label}`);
      }
    }

    return results;
  }

  function fillEditorContent(editorName, text, doc) {
    // 方法1: 使用 UEditor API
    try {
      const editor = doc.defaultView.UE && doc.defaultView.UE.getEditor(editorName);
      if (editor && typeof editor.setContent === 'function') {
        editor.setContent(text);
        // 同步到 inpDiv
        const inpDivId = editorName.replace('answerEditor', 'inpDiv');
        const inpDiv = doc.getElementById(inpDivId);
        if (inpDiv) inpDiv.innerHTML = text;
        logger.log(`UEditor 填入: ${editorName} = ${text.substring(0, 50)}`);
        return true;
      }
    } catch (e) {
      logger.warn(`UEditor API 失败，尝试备用方案: ${e.message}`);
    }

    // 方法2: 直接设置 textarea 值
    const textarea = doc.querySelector(`textarea[name="${editorName}"], textarea#${editorName}`);
    if (textarea) {
      const nativeSetter = Object.getOwnPropertyDescriptor(
        window.HTMLTextAreaElement.prototype, 'value'
      ).set;
      nativeSetter.call(textarea, text);
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
      textarea.dispatchEvent(new Event('change', { bubbles: true }));

      // 同步到 inpDiv
      const inpDivId = editorName.replace('answerEditor', 'inpDiv');
      const inpDiv = doc.getElementById(inpDivId);
      if (inpDiv) inpDiv.innerHTML = text;

      logger.log(`直接填入: ${editorName} = ${text.substring(0, 50)}`);
      return true;
    }

    logger.warn(`未找到编辑器: ${editorName}`);
    return false;
  }

  function fillFillBlankAnswers(question, answers, doc) {
    const answerList = Array.isArray(answers) ? answers : [answers];
    for (let i = 0; i < answerList.length && i < question.editorNames.length; i++) {
      fillEditorContent(question.editorNames[i], answerList[i], doc);
    }
  }

  function fillShortAnswerAnswer(question, text, doc) {
    const editorId = question.editorId || ('answer' + question.id);
    fillEditorContent(editorId, text, doc);
  }

  function fillReadingAnswers(question, subAnswers, doc) {
    for (const subA of subAnswers) {
      const subQ = question.subQuestions.find(sq => sq.index === subA.subIndex);
      if (!subQ) continue;

      switch (subQ.type) {
        case QuestionType.SINGLE_CHOICE:
        case QuestionType.TRUE_FALSE:
        case QuestionType.MULTI_CHOICE:
          fillChoiceAnswer(subQ.element, subA.answer, subQ.isMulti);
          break;
        case QuestionType.FILL_BLANK:
          fillFillBlankAnswers(subQ, subA.answer, doc);
          break;
        case QuestionType.SHORT_ANSWER:
          fillShortAnswerAnswer(subQ, subA.answer, doc);
          break;
      }
    }
  }

  // ==================== 导航 ====================

  function findNextChapterWithWork() {
    const catalogItems = document.querySelectorAll('#coursetree .posCatalog_select');
    const currentChapterId = document.querySelector('#curChapterId')?.value;

    let foundCurrent = false;
    for (const item of catalogItems) {
      const idMatch = item.id.match(/^cur(\d+)$/);
      if (!idMatch) continue;
      const chapterId = idMatch[1];

      if (foundCurrent) {
        const hasTask = item.querySelector('.orangeNew, .catalog_points_yi');
        if (hasTask) {
          const name = item.querySelector('.posCatalog_name')?.textContent?.trim() || '';
          return { chapterId, name, element: item };
        }
      }
      if (chapterId === currentChapterId) {
        foundCurrent = true;
      }
    }
    return null;
  }

  async function navigateToChapter(chapterId) {
    const item = document.querySelector(`#cur${chapterId} .posCatalog_name`);
    if (item) {
      item.click();
      logger.log(`导航到章节: ${chapterId}`);
      return true;
    }
    logger.warn(`未找到章节: ${chapterId}`);
    return false;
  }

  // ---- 卡片级别导航（章节内多卡片切换） ----

  function getCardList() {
    const cardsDoc = getCardsDocument();
    if (!cardsDoc) return [];
    const items = cardsDoc.querySelectorAll('#prev_tab .prev_ul li[cardid]');
    const cards = [];
    items.forEach(li => {
      const cardId = li.getAttribute('cardid');
      const name = li.querySelector('.spanText')?.textContent?.trim() || '';
      const isActive = li.classList.contains('active');
      const num = li.querySelector('.num')?.textContent?.trim() || '';
      const onclick = li.getAttribute('onclick') || '';
      cards.push({ cardId, name, num, isActive, element: li, onclick });
    });
    return cards;
  }

  function getCurrentCardIndex() {
    const cardsDoc = getCardsDocument();
    if (!cardsDoc) return -1;
    const items = cardsDoc.querySelectorAll('#prev_tab .prev_ul li[cardid]');
    for (let i = 0; i < items.length; i++) {
      if (items[i].classList.contains('active')) return i;
    }
    return -1;
  }

  function findNextCardWithWork() {
    const cards = getCardList();
    if (cards.length === 0) return null;

    const currentIdx = getCurrentCardIndex();
    for (let i = currentIdx + 1; i < cards.length; i++) {
      // 尝试激活并检测是否有题目
      // 通过检查卡片对应的 iframe 是否有 ans-job-icon
      return cards[i];
    }
    return null;
  }

  async function switchToCard(cardIndex) {
    const cards = getCardList();
    if (cardIndex < 0 || cardIndex >= cards.length) return false;

    const card = cards[cardIndex];
    // 调用 changeDisplayContent 或直接点击
    if (card.element) {
      card.element.click();
      logger.log(`切换到卡片: ${card.name} (${card.num})`);
      await new Promise(r => setTimeout(r, 2000));
      return true;
    }
    return false;
  }

  // ---- 综合检测：在当前章节所有卡片中寻找题目 ----

  async function findWorkInCurrentChapter() {
    const cards = getCardList();
    if (cards.length === 0) {
      // 没有卡片列表，直接检测当前 iframe
      const doc = getInnerWorkDocument();
      if (doc && doc.querySelector('.TiMu.newTiMu')) return doc;
      return null;
    }

    for (let i = 0; i < cards.length; i++) {
      // 先检查当前活跃的卡片
      if (i === 0) {
        const doc = getInnerWorkDocument();
        if (doc && doc.querySelector('.TiMu.newTiMu')) return doc;
      }

      // 切换到下一个卡片
      if (i > 0) {
        await switchToCard(i);
      }

      const doc = getInnerWorkDocument();
      if (doc && doc.querySelector('.TiMu.newTiMu')) {
        logger.log(`在卡片 "${cards[i].name}" 中发现题目`);
        return doc;
      }

      // 检查是否有 .ans-job-icon (未完成任务标记)
      const cardsDoc = getCardsDocument();
      if (cardsDoc) {
        const jobIcons = cardsDoc.querySelectorAll('.ans-job-icon');
        if (jobIcons.length > 0) {
          logger.log(`卡片 "${cards[i].name}" 有 ${jobIcons.length} 个任务点`);
        }
      }
    }

    return null;
  }

  async function findWorkAcrossChapters() {
    // 首先在当前章节的所有卡片中查找
    const doc = await findWorkInCurrentChapter();
    if (doc) return doc;

    // 如果当前章节没有，查找下一个章节
    logger.log('当前章节无题目，查找下一个章节...');
    const nextChapter = findNextChapterWithWork();
    if (!nextChapter) return null;

    await navigateToChapter(nextChapter.chapterId);
    await new Promise(r => setTimeout(r, 3000));

    return await findWorkInCurrentChapter();
  }

  // ==================== 主流程 ====================

  async function detectAndParse() {
    logger.log('正在检测题目...');
    const workDoc = await waitForWorkDocument(15000);

    if (!workDoc) {
      logger.warn('未检测到答题页面，请确保当前页面有题目');
      return false;
    }

    const questions = parseAllQuestions(workDoc);
    if (questions.length === 0) {
      logger.warn('未解析到任何题目');
      return false;
    }

    appState.questions = questions;
    buildAnswerSheet(questions.length);

    // 检测已答题目
    for (const q of questions) {
      const answerInput = workDoc.querySelector(`input#answer${q.id}`);
      if (answerInput && answerInput.value) {
        markAnswered(q.index);
      }
    }

    logger.log(`共检测到 ${questions.length} 道题目`);
    return true;
  }

  async function solveAllQuestions() {
    if (appState.questions.length === 0) {
      logger.warn('没有题目，请先检测题目');
      return false;
    }

    const workDoc = getInnerWorkDocument();
    if (!workDoc) {
      logger.error('无法访问题目页面');
      return false;
    }

    // 构建提示词并调用 API
    try {
      const messages = buildBatchPrompt(appState.questions);
      const data = await callDeepSeek(messages);
      const answers = parseAIResponse(data);

      // 构建答案映射
      const answerMap = new Map();
      for (const item of answers) {
        answerMap.set(item.index, item.answer);
      }

      // 逐个填写答案
      for (const q of appState.questions) {
        const answer = answerMap.get(q.index);
        if (answer === undefined) {
          logger.warn(`题目 ${q.index} 未获取到答案`);
          continue;
        }

        const qEl = q.element;
        try {
          switch (q.type) {
            case QuestionType.SINGLE_CHOICE:
            case QuestionType.TRUE_FALSE:
            case QuestionType.MULTI_CHOICE:
              fillChoiceAnswer(qEl, answer, q.isMulti);
              break;
            case QuestionType.FILL_BLANK:
              fillFillBlankAnswers(q, answer, workDoc);
              break;
            case QuestionType.SHORT_ANSWER:
              fillShortAnswerAnswer(q, answer, workDoc);
              break;
            case QuestionType.READING_COMP:
              fillReadingAnswers(q, answer, workDoc);
              break;
            default:
              logger.warn(`不支持的题型: ${q.type}`);
              continue;
          }
          markAnswered(q.index);
        } catch (e) {
          logger.error(`题目 ${q.index} 填写失败: ${e.message}`);
        }
      }

      logger.log('所有题目处理完毕');
      return true;
    } catch (e) {
      logger.error(`答题失败: ${e.message}`);
      return false;
    }
  }

  async function saveWork() {
    const workDoc = getInnerWorkDocument();
    if (!workDoc) return;

    const saveBtn = workDoc.querySelector('#tempsave');
    if (saveBtn) {
      saveBtn.click();
      logger.log('已保存答案');
      await new Promise(r => setTimeout(r, 2000));
    }
  }

  async function autoAnswerLoop() {
    appState.running = true;
    logger.log('===== 自动答题开始 =====');

    while (appState.running) {
      // 在当前章节的卡片中查找题目
      const workDoc = await findWorkAcrossChapters();
      if (!workDoc) {
        logger.log('没有更多题目，自动答题结束');
        break;
      }

      // 解析并答题
      const questions = parseAllQuestions(workDoc);
      if (questions.length === 0) {
        logger.warn('未解析到题目');
        continue;
      }

      appState.questions = questions;
      buildAnswerSheet(questions.length);

      // 检测已答题目
      for (const q of questions) {
        const answerInput = workDoc.querySelector(`input#answer${q.id}`);
        if (answerInput && answerInput.value) {
          markAnswered(q.index);
        }
      }

      logger.log(`共检测到 ${questions.length} 道题目`);

      // 答题
      await solveAllQuestions();

      // 暂存
      await saveWork();

      // 在当前章节的其他卡片中继续查找
      const cardsDoc = getCardsDocument();
      if (cardsDoc) {
        const jobIcons = cardsDoc.querySelectorAll('.ans-job-icon');
        const unfinshedIcons = Array.from(jobIcons).filter(
          icon => !icon.parentElement.classList.contains('ans-job-finished')
        );
        if (unfinshedIcons.length > 0) {
          logger.log(`当前章节还有 ${unfinshedIcons.length} 个未完成任务`);
        }
      }

      // 尝试切换到当前章节的下一个卡片
      const nextCard = findNextCardWithWork();
      if (nextCard) {
        await switchToCard(getCardList().indexOf(nextCard));
        continue;
      }

      // 没有更多卡片，查找下一个章节
      const nextChapter = findNextChapterWithWork();
      if (!nextChapter) {
        logger.log('没有更多待做章节，自动答题结束');
        break;
      }

      logger.log(`导航到下一节: ${nextChapter.name}`);
      await navigateToChapter(nextChapter.chapterId);
      await new Promise(r => setTimeout(r, 3000));
    }

    appState.running = false;
    startBtn.textContent = '启动答题';
    startBtn.style.background = '#2563eb';
    logger.log('===== 自动答题结束 =====');
  }

  // ==================== 初始化 ====================

  const { startBtn, detectBtn } = await createPanel();

  startBtn.addEventListener('click', async () => {
    if (appState.running) {
      appState.running = false;
      startBtn.textContent = '启动答题';
      startBtn.style.background = '#2563eb';
      logger.log('已停止');
      return;
    }
    startBtn.textContent = '停止';
    startBtn.style.background = '#f44336';
    autoAnswerLoop();
  });

  detectBtn.addEventListener('click', async () => {
    await detectAndParse();
  });

  // 自动答题
  if (await GM_getValue('cx_auto_answer', false)) {
    logger.log('自动答题已启用，等待页面就绪...');
    setTimeout(() => autoAnswerLoop(), 3000);
  }

  // 暴露 API 到全局
  window.__cxHelper = {
    detectAndParse,
    solveAllQuestions,
    autoAnswerLoop,
    getInnerWorkDocument,
    getCardsDocument,
    getWorkIframe,
    parseAllQuestions,
    fillChoiceAnswer,
    fillEditorContent,
    fillFillBlankAnswers,
    fillShortAnswerAnswer,
    fillReadingAnswers,
    findNextChapterWithWork,
    findNextCardWithWork,
    findWorkInCurrentChapter,
    findWorkAcrossChapters,
    switchToCard,
    getCardList,
    QuestionType,
    logger,
    get apiKey() { return apiInput?.value ?? ''; },
    get questions() { return appState.questions; },
    get state() { return appState; },
  };

  logger.log('超星助手已加载');
})();
