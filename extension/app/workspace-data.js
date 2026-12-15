(() => {
  'use strict';

  const TCO = (window.TCO = window.TCO || {});

  function buildWorkItems(lang) {
    const zh = lang === 'zh-Hant';
    const now = Date.now();
    const hour = 3600000;

    return [
      {
        id: 'work-1',
        isWorkMock: true,
        unread: true,
        timestamp: now - hour * 0.4,
        author: {
          username: zh ? '資訊架構團隊' : 'Enterprise Infrastructure',
          email: 'infra-ops@company.com',
          avatarLetter: 'I',
          avatarColor: '#0f548c'
        },
        mockSubject: zh
          ? '[系統通知] 本週末例行網路與憑證維護窗口確認'
          : '[Maintenance Notice] Weekend Network & Certificate Renewal Window',
        mockPreview: zh
          ? '本週六 02:00–04:30 將進行內網負載平衡器憑證輪替，預計不影響對外服務…'
          : 'Routine internal load balancer certificate rotation is scheduled for Saturday 02:00–04:30…',
        blockedBanner: false,
        bodyHtml: zh
          ? `<div class="tco-mock-body">
               <p class="tco-mock-kicker">變更管理編號 CHG-2026-0418</p>
               <h3>例行憑證更新與健康檢查通知</h3>
               <p>各位同仁好：</p>
               <p>系統維運組將於本週六 <strong>02:00 – 04:30</strong> 執行季度 TLS 憑證輪替與備援節點演練。</p>
               <div class="tco-mock-panel">
                 <div><strong>影響範圍：</strong> 內部管理入口網站（短暫重連約 15 秒）</div>
                 <div><strong>復原方案：</strong> 已保留既有憑證快照，如有異常將於 5 分鐘內切回</div>
                 <div><strong>聯絡窗口：</strong> 維運值班台分機 #4100</div>
               </div>
               <p>如各部門於該時段有排程批次作業，請於週五 17:00 前回覆確認。</p>
             </div>`
          : `<div class="tco-mock-body">
               <p class="tco-mock-kicker">Change Ticket CHG-2026-0418</p>
               <h3>Quarterly Certificate Renewal &amp; Failover Verification</h3>
               <p>Hi team,</p>
               <p>Infrastructure Operations will perform scheduled TLS certificate rotation on Saturday between <strong>02:00 and 04:30</strong>.</p>
               <div class="tco-mock-panel">
                 <div><strong>Scope:</strong> Internal management portals (brief ~15s session reconnect)</div>
                 <div><strong>Rollback:</strong> Previous certificate bundle archived for immediate 5-minute revert</div>
                 <div><strong>On-call Contact:</strong> Operations Desk ext. #4100</div>
               </div>
               <p>Please reply before Friday 17:00 if your team has batch jobs scheduled during this window.</p>
             </div>`
      },
      {
        id: 'work-2',
        isWorkMock: true,
        unread: true,
        timestamp: now - hour * 2.2,
        author: {
          username: zh ? '專案管理辦公室' : 'Project Management Office',
          email: 'pmo-updates@company.com',
          avatarLetter: 'P',
          avatarColor: '#1c5d58'
        },
        mockSubject: zh
          ? 'Q4 系統升級進度週報與下週里程碑核對'
          : 'Q4 Platform Upgrade Weekly Status & Next Milestone Sign-off',
        mockPreview: zh
          ? '附件整理了本週三個子系統的驗收進度，請各負責人於週四中午前更新風險清單…'
          : 'Summary of acceptance progress across three workstreams; please update the risk register by Thursday noon…',
        blockedBanner: true,
        bodyHtml: zh
          ? `<div class="tco-mock-body">
               <p class="tco-mock-kicker">季度專案週報</p>
               <h3>Q4 平台升級進度摘要</h3>
               <p>本週主要完成項目如下：</p>
               <div class="tco-mock-panel">
                 <div>1. 測試環境備份還原演練完成，RTO 符合目標值。</div>
                 <div>2. 監控告警門檻調整已套用至預備環境。</div>
                 <div>3. 下週二 10:30 將召開上線前跨組檢核會議。</div>
               </div>
               <p>請各負責人於週四 12:00 前完成檢核表勾選。</p>
             </div>`
          : `<div class="tco-mock-body">
               <p class="tco-mock-kicker">Weekly Program Digest</p>
               <h3>Q4 Platform Upgrade Status Summary</h3>
               <p>Highlights completed this week:</p>
               <div class="tco-mock-panel">
                 <div>1. Staging backup and restore drill passed within target RTO.</div>
                 <div>2. Updated alert thresholds deployed to pre-production monitors.</div>
                 <div>3. Go-live readiness review scheduled for Tuesday at 10:30.</div>
               </div>
               <p>Please sign off on your checklist items before Thursday 12:00.</p>
             </div>`
      },
      {
        id: 'work-3',
        isWorkMock: true,
        unread: false,
        timestamp: now - hour * 26,
        author: {
          username: zh ? '資訊安全通報' : 'Information Security',
          email: 'security-alerts@company.com',
          avatarLetter: 'S',
          avatarColor: '#7a3b2e'
        },
        mockSubject: zh
          ? '[資安宣導] 瀏覽器擴充套件與端點憑證盤點提醒'
          : '[Security Advisory] Quarterly Browser & Endpoint Compliance Reminder',
        mockPreview: zh
          ? '提醒各位同仁於月底前確認工作站系統更新至最新安全修補層級…'
          : 'Reminder to verify workstations have the latest monthly security patches applied before month-end…',
        blockedBanner: false,
        bodyHtml: zh
          ? `<div class="tco-mock-body">
               <p class="tco-mock-kicker">季度合規提醒</p>
               <h3>工作站安全修補檢查</h3>
               <p>請確認本機作業系統與瀏覽器均已套用最新安全更新，並妥善保管硬體金鑰與帳號密碼，切勿於外部網站重複使用企業憑證。</p>
             </div>`
          : `<div class="tco-mock-body">
               <p class="tco-mock-kicker">Quarterly Compliance</p>
               <h3>Workstation Security Patch Verification</h3>
               <p>Please ensure your operating system and browser are updated to the latest security patch level and never reuse corporate credentials on external services.</p>
             </div>`
      }
    ];
  }

  function buildWorkCalendar(lang) {
    const zh = lang === 'zh-Hant';
    return [
      {
        time: '09:30 – 10:00',
        title: zh ? '每日維運站立會議' : 'Daily Operations Stand-up',
        location: zh ? '線上會議室 A' : 'Teams · Room A',
        color: '#0f6cbd'
      },
      {
        time: '11:00 – 12:00',
        title: zh ? '系統容量與監控指標檢討' : 'Capacity & Monitoring Metrics Review',
        location: zh ? '會議室 4B' : 'Conference Room 4B',
        color: '#107c10'
      },
      {
        time: '14:30 – 15:30',
        title: zh ? 'Q4 變更窗口前置審核' : 'Q4 Change Window Pre-Approval',
        location: zh ? '線上會議室 C' : 'Teams · Room C',
        color: '#8764b8'
      },
      {
        time: '16:30 – 17:00',
        title: zh ? '資安修補進度同步' : 'Security Patch Status Sync',
        location: zh ? '線上會議' : 'Online Meeting',
        color: '#c42b1c'
      }
    ];
  }

  TCO.WorkData = {
    buildWorkItems,
    buildWorkCalendar
  };
})();
