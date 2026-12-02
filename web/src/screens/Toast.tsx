import { useEffect } from 'react';
import { Icon } from '../lib/icons';

export type ToastData = { text: string; sub?: string; error?: boolean; undo?: () => void | Promise<void> };

export function Toast({ data, onClose }: { data: ToastData; onClose: () => void }) {
  useEffect(() => {
    const id = setTimeout(onClose, 4000);
    return () => clearTimeout(id);
  }, [data, onClose]);

  return (
    <div className="toast" role="status" aria-live="polite">
      <span className={`ok ${data.error ? 'err' : ''}`}><Icon name={data.error ? 'x' : 'check'} size={16} /></span>
      <span className="tt">{data.text}{data.sub && <small>{data.sub}</small>}</span>
      {data.undo && <button onClick={async () => { onClose(); await data.undo!(); }}>Отменить</button>}
    </div>
  );
}
