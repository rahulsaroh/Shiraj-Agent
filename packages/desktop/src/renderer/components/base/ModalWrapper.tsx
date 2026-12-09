import type { ModalProps } from '@arco-design/web-react';
import { Modal, Button } from '@arco-design/web-react';
import { Close } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import React from 'react';

interface ModalWrapperProps extends Omit<ModalProps, 'title'> {
  children?: React.ReactNode;
  title?: React.ReactNode;
  showCustomClose?: boolean;
}

const ModalWrapper: React.FC<ModalWrapperProps> = ({
  children,
  title,
  showCustomClose = true,
  onCancel,
  className = '',
  ...props
}) => {
  const { t } = useTranslation();
  return (
    <Modal {...props} title={null} closable={false} onCancel={onCancel} className={`aionui-modal ${className}`}>
      <div>
        {showCustomClose && title && (
          <div className='aionui-modal-header'>
            <h3 className='aionui-modal-title'>{title}</h3>
            <Button
              type='text'
              size='mini'
              onClick={onCancel}
              className='aionui-modal-close-btn'
              aria-label={t('common.close', { defaultValue: 'Close' })}
            >
              <Close size={20} fill='var(--bg-6)' />
            </Button>
          </div>
        )}
        {children}
      </div>
    </Modal>
  );
};

export default ModalWrapper;
