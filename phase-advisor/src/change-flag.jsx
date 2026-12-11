import { useEffect } from 'react';
import ForgeReconciler from '@forge/react';
import { invoke, showFlag } from '@forge/bridge';

// @doppel:begin block=change-flag req=R15,R46 design=codegeist-phase-advisor/auto-advice

// @doppel:req R46 -- on issue view, ask once whether a flag is due and show it; nothing is posted and no transition is blocked
const ChangeFlag = () => {
  useEffect(() => {
    let alive = true;
    invoke('checkFlag')
      .then((r) => {
        if (!alive || !r?.show) return;
        showFlag({ id: 'phase-advisor-open-risks', title: 'Phase Advisor', description: r.message, type: 'info', isAutoDismiss: false });
      })
      .catch(() => {});
    return () => { alive = false; };
  }, []);
  return null;
};

ForgeReconciler.render(<ChangeFlag />);

// @doppel:end block=change-flag
