/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Button, Input, InputNumber, Modal, Select, Tag } from '@arco-design/web-react';
import { Plus } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import type { LifePersonItem, LifePersonRelation } from '@/common/lifeos/lifeCockpitTypes';
import styles from '../Cockpit.module.css';

export type PeopleSectionViewProps = {
  people: LifePersonItem[];
  onLogContact: (personId: string) => void;
  onAddPerson: (input: Omit<LifePersonItem, 'id' | 'contactedToday'>) => void;
};

const RELATIONS: Array<{ value: LifePersonRelation; defaultLabel: string }> = [
  { value: 'family', defaultLabel: 'Family' },
  { value: 'friend', defaultLabel: 'Friend' },
  { value: 'mentor', defaultLabel: 'Mentor' },
  { value: 'colleague', defaultLabel: 'Colleague' },
  { value: 'client', defaultLabel: 'Client' },
];

/** Personal CRM cards with initial avatars, overdue vs recent glow, and 1-tap Called/Texted/Saw buttons. */
export const PeopleSectionView: React.FC<PeopleSectionViewProps> = ({ people, onLogContact, onAddPerson }) => {
  const { t } = useTranslation();
  const [addOpen, setAddOpen] = useState(false);
  const [name, setName] = useState('');
  const [relation, setRelation] = useState<LifePersonRelation>('friend');
  const [cadenceDays, setCadenceDays] = useState<number>(7);

  const handleAdd = () => {
    if (!name.trim()) return;
    onAddPerson({ name: name.trim(), relation, cadenceDays: Math.max(1, cadenceDays || 7) });
    setName('');
    setRelation('friend');
    setCadenceDays(7);
    setAddOpen(false);
  };

  return (
    <div className={styles.viewStack} data-testid='cockpit-people-view'>
      <div className={styles.cardHeader}>
        <div>
          <h1 className={styles.greetingHeading}>
            {t('ecosystem.lifeCard.cockpit.people.title', { defaultValue: 'People' })}
          </h1>
          <span className={styles.cardMeta}>
            {t('ecosystem.lifeCard.cockpit.people.subtitle', {
              defaultValue: 'Keep close relationships warm with 1-tap check-ins',
            })}
          </span>
        </div>
        <Button type='primary' size='small' icon={<Plus size={13} />} onClick={() => setAddOpen(true)}>
          {t('ecosystem.lifeCard.cockpit.people.addBtn', { defaultValue: 'Add person' })}
        </Button>
      </div>

      <div className={styles.twoColGrid}>
        {people.map((person) => {
          const initial = person.name.trim().charAt(0).toUpperCase() || '?';
          return (
            <div key={person.id} className={styles.glassCard} data-testid={`cockpit-person-${person.id}`}>
              <div className='flex items-center gap-12px'>
                <div className={`${styles.personAvatar} ${person.contactedToday ? styles.personAvatarRecent : ''}`}>
                  {initial}
                </div>
                <div className='min-w-0 flex-1'>
                  <div className='flex items-center gap-8px'>
                    <h3 className={styles.cardTitle}>{person.name}</h3>
                    <Tag size='small' color={person.contactedToday ? 'orangered' : 'gray'}>
                      {t(`ecosystem.lifeCard.cockpit.people.relations.${person.relation}`, {
                        defaultValue: person.relation,
                      })}
                    </Tag>
                  </div>
                  <div className={styles.cardMeta}>
                    {person.contactedToday
                      ? t('ecosystem.lifeCard.cockpit.people.contactedToday', { defaultValue: 'Contacted today' })
                      : t('ecosystem.lifeCard.cockpit.people.cadenceMeta', {
                          days: person.cadenceDays,
                          defaultValue: `Check in every ${person.cadenceDays}d`,
                        })}
                  </div>
                </div>
              </div>

              <div className='grid gap-8px pt-4px' style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
                {(['called', 'texted', 'saw'] as const).map((mode) => (
                  <Button
                    key={mode}
                    size='small'
                    shape='round'
                    type={person.contactedToday && mode === 'called' ? 'primary' : 'outline'}
                    data-testid={`cockpit-person-${person.id}-${mode}`}
                    onClick={() => onLogContact(person.id)}
                  >
                    {t(`ecosystem.lifeCard.cockpit.people.${mode}`, {
                      defaultValue: mode.charAt(0).toUpperCase() + mode.slice(1),
                    })}
                  </Button>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      <Modal
        visible={addOpen}
        title={t('ecosystem.lifeCard.cockpit.people.addTitle', { defaultValue: 'Add person' })}
        onCancel={() => setAddOpen(false)}
        onOk={handleAdd}
      >
        <div className='flex flex-col gap-10px'>
          <Input
            value={name}
            placeholder={t('ecosystem.lifeCard.cockpit.people.namePlaceholder', { defaultValue: 'Name' })}
            onChange={setName}
          />
          <Select value={relation} onChange={(v) => setRelation(v as LifePersonRelation)}>
            {RELATIONS.map((rel) => (
              <Select.Option key={rel.value} value={rel.value}>
                {t(`ecosystem.lifeCard.cockpit.people.relations.${rel.value}`, { defaultValue: rel.defaultLabel })}
              </Select.Option>
            ))}
          </Select>
          <InputNumber
            min={1}
            value={cadenceDays}
            placeholder={t('ecosystem.lifeCard.cockpit.people.cadencePlaceholder', { defaultValue: 'Cadence (days)' })}
            onChange={(val) => setCadenceDays(typeof val === 'number' ? val : 7)}
          />
        </div>
      </Modal>
    </div>
  );
};
