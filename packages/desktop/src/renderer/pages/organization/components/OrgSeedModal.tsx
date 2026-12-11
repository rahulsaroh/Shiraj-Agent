/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Modal, Input, Message, Button } from '@arco-design/web-react';
import { Upload } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import { applyOrgTemplateInStore, useOrgStore } from '../store/useOrgStore';
import { ORG_TEMPLATES } from '../utils/defaultOrgSeed';

type OrgSeedModalProps = {
  visible: boolean;
  onClose: () => void;
};

export const OrgSeedModal: React.FC<OrgSeedModalProps> = ({ visible, onClose }) => {
  const { t } = useTranslation();
  const { hierarchy } = useOrgStore();
  const [jsonContent, setJsonContent] = useState(() => JSON.stringify(hierarchy, null, 2));
  const [importing, setImporting] = useState(false);

  const handleImport = async () => {
    try {
      const parsed = JSON.parse(jsonContent);
      if (!parsed || !parsed.rootCeo || !Array.isArray(parsed.departments)) {
        throw new Error('Seed JSON must include rootCeo and departments array.');
      }

      setImporting(true);
      localStorage.setItem('aionui:org-hierarchy', JSON.stringify(parsed));
      Message.success('Organization hierarchy seed loaded successfully!');
      window.location.reload();
      onClose();
    } catch (err) {
      Message.error(`Import failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setImporting(false);
    }
  };

  return (
    <Modal
      title={
        <div className='flex items-center gap-8px'>
          <Upload size={16} theme='outline' fill='currentColor' className='text-primary' />
          <span>Organization Corporate Hierarchy Seed</span>
        </div>
      }
      visible={visible}
      onOk={handleImport}
      onCancel={onClose}
      confirmLoading={importing}
      okText='Apply JSON Hierarchy'
      cancelText='Cancel'
      style={{ width: 620 }}
    >
      <div className='flex flex-col gap-10px'>
        <div className='text-12px text-t-secondary'>
          {t('team.organization.templatesDetails', {
            defaultValue:
              'Templates add departments, teams, and recommended roles with skills. Applying a template again skips anything that already exists and never overwrites your edits.',
          })}
        </div>
        <div className='flex flex-col gap-6px'>
          {ORG_TEMPLATES.map((template) => (
            <div
              key={template.id}
              className='flex items-center justify-between gap-8px rounded-6px border border-border-2 bg-fill-2 p-8px'
            >
              <div className='min-w-0'>
                <div className='text-12px font-semibold text-t-primary'>{template.name}</div>
                <div className='truncate text-11px text-t-secondary'>{template.description}</div>
              </div>
              <Button
                size='mini'
                type='outline'
                onClick={() => {
                  const result = applyOrgTemplateInStore(template.id);
                  setJsonContent(JSON.stringify(result.hierarchy, null, 2));
                  Message.success(
                    t('team.organization.templateApplied', {
                      defaultValue:
                        'Template applied: {{createdDepartments}} department(s) and {{createdMembers}} role(s) created; {{skipped}} item(s) already existed.',
                      createdDepartments: result.createdDepartments.length,
                      createdMembers: result.createdMembers.length,
                      skipped: result.skippedDepartments.length + result.skippedMembers.length,
                    })
                  );
                }}
              >
                {t('team.organization.templateApply', { defaultValue: 'Apply template' })}
              </Button>
            </div>
          ))}
        </div>
        <div className='text-12px text-t-secondary'>
          Configure or export the complete corporate hierarchy (Root CEO, Departments, Sub-Teams, Leaders, and
          Specialists).
        </div>
        <Input.TextArea rows={14} value={jsonContent} onChange={setJsonContent} className='font-mono text-11px' />
      </div>
    </Modal>
  );
};

export default OrgSeedModal;
