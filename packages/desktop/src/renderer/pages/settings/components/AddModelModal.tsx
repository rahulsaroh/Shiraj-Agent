import type { IProvider } from '@/common/config/storage';
import type { PriceEntry } from '@/common/costs/types';
import {
  getCustomPriceEntry,
  hasCustomPriceOverride,
  removeModelPrice,
  resolvePriceEntry,
  setModelPrice,
} from '@/common/costs/priceTable';
import {
  type ModelImageInputChoice,
  type ModelOpenAiApiModeChoice,
  supportsOpenAiApiMode,
  updateModelSettings,
} from '@/common/utils/modelCapabilities';
import ModalHOC from '@/renderer/utils/ui/ModalHOC';
import AionModal from '@/renderer/components/base/AionModal';
import { Button, Collapse, InputNumber, Select } from '@arco-design/web-react';
import { PreviewOpen } from '@icon-park/react';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import useModeModeList from '@renderer/hooks/agent/useModeModeList';
import {
  isNewApiPlatform,
  NEW_API_PROTOCOL_OPTIONS,
  detectNewApiProtocol,
} from '@/renderer/utils/model/modelPlatforms';

const toOptionalNumber = (value: number | string | undefined): number | undefined => {
  if (value === undefined || value === null || value === '') return undefined;
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) && num >= 0 ? num : undefined;
};

const formatPlaceholderRate = (value: number): string => {
  if (!Number.isFinite(value)) return '0';
  return Number(value.toFixed(4)).toString();
};

const AddModelModal = ModalHOC<{ data?: IProvider; model?: string; onSubmit: (model: IProvider) => void }>(
  ({ modalProps, data, model: editingModel, onSubmit, modalCtrl }) => {
    const { t } = useTranslation();
    const [models, setModels] = useState<string[]>([]);
    const [modelProtocol, setModelProtocol] = useState<string>('openai');
    const [imageInput, setImageInput] = useState<ModelImageInputChoice>('auto');
    const [openAiApiMode, setOpenAiApiMode] = useState<ModelOpenAiApiModeChoice>('auto');
    const [inputPrice, setInputPrice] = useState<number | undefined>(undefined);
    const [outputPrice, setOutputPrice] = useState<number | undefined>(undefined);
    const [cacheReadPrice, setCacheReadPrice] = useState<number | undefined>(undefined);
    const [cacheWritePrice, setCacheWritePrice] = useState<number | undefined>(undefined);
    const [thoughtPrice, setThoughtPrice] = useState<number | undefined>(undefined);
    const [pricingReset, setPricingReset] = useState(false);
    const isNewApi = isNewApiPlatform(data?.platform ?? '');
    const isEditing = Boolean(editingModel);
    const { data: modelList, isLoading } = useModeModeList(data?.platform, data?.base_url, data?.api_key);
    const existingModels = data?.models || [];
    const showOpenAiApiMode = supportsOpenAiApiMode(data?.platform ?? '', modelProtocol);

    const placeholderModel = editingModel ?? (models.length === 1 ? models[0] : 'default');
    const defaultPriceEntry = useMemo(() => resolvePriceEntry(placeholderModel), [placeholderModel]);
    const hasCustomPriceInput =
      inputPrice !== undefined ||
      outputPrice !== undefined ||
      cacheReadPrice !== undefined ||
      cacheWritePrice !== undefined ||
      thoughtPrice !== undefined;
    const hasExistingCustomPrice = Boolean(
      editingModel && (hasCustomPriceOverride(editingModel) || data?.model_settings?.[editingModel]?.pricing)
    );
    const canResetPricing = hasCustomPriceInput || hasExistingCustomPrice;

    const optionsList = useMemo(() => {
      // 处理新的数据格式，可能包含 fix_base_url
      const fetchedModels = Array.isArray(modelList) ? modelList : modelList?.models || [];
      if (!fetchedModels || !data?.models) return fetchedModels;
      return fetchedModels.map((item) => {
        return Object.assign(item, { disabled: data.models.includes(item.value) });
      });
    }, [modelList, data?.models]);

    useEffect(() => {
      if (!modalProps.visible) return;

      setModels([]);
      const settings = editingModel ? data?.model_settings?.[editingModel] : undefined;
      setImageInput(settings?.image_input ?? 'auto');
      setOpenAiApiMode(settings?.openai_api_mode ?? 'auto');
      setModelProtocol(editingModel ? (data?.model_protocols?.[editingModel] ?? 'openai') : 'openai');

      const existingPricing = editingModel ? (getCustomPriceEntry(editingModel) ?? settings?.pricing ?? null) : null;
      setInputPrice(existingPricing?.inputPricePerM);
      setOutputPrice(existingPricing?.outputPricePerM);
      setCacheReadPrice(existingPricing?.cacheReadPricePerM);
      setCacheWritePrice(existingPricing?.cacheWritePricePerM);
      setThoughtPrice(existingPricing?.thoughtPricePerM);
      setPricingReset(false);
    }, [data, editingModel, modalProps.visible]);

    const handleResetPricing = useCallback(() => {
      setInputPrice(undefined);
      setOutputPrice(undefined);
      setCacheReadPrice(undefined);
      setCacheWritePrice(undefined);
      setThoughtPrice(undefined);
      setPricingReset(true);
    }, []);

    const handleConfirm = useCallback(() => {
      if (!data || (!editingModel && !models.length)) return;
      const splitModels = models
        .flatMap((m) => (typeof m === 'string' ? m.split(',') : [m]))
        .map((m) => (typeof m === 'string' ? m.trim() : m))
        .filter(Boolean);
      const targetModels = editingModel ? [editingModel] : splitModels;

      const hasInputOrOutput = inputPrice !== undefined || outputPrice !== undefined;
      let nextPricingArg: PriceEntry | null | undefined = undefined;

      if (hasInputOrOutput) {
        const entry: PriceEntry = {
          inputPricePerM: inputPrice ?? defaultPriceEntry.inputPricePerM,
          outputPricePerM: outputPrice ?? defaultPriceEntry.outputPricePerM,
          ...(cacheReadPrice !== undefined ? { cacheReadPricePerM: cacheReadPrice } : {}),
          ...(cacheWritePrice !== undefined ? { cacheWritePricePerM: cacheWritePrice } : {}),
          ...(thoughtPrice !== undefined ? { thoughtPricePerM: thoughtPrice } : {}),
        };
        nextPricingArg = entry;
        for (const model of targetModels) {
          setModelPrice(model, entry);
        }
      } else if (isEditing || pricingReset) {
        nextPricingArg = null;
        for (const model of targetModels) {
          removeModelPrice(model);
        }
      }

      const updatedData: IProvider = {
        ...data,
        models: editingModel ? existingModels : [...existingModels, ...splitModels],
        model_settings: updateModelSettings(
          data.model_settings,
          targetModels,
          imageInput,
          showOpenAiApiMode ? openAiApiMode : 'auto',
          nextPricingArg
        ),
      };

      // new-api 平台：为每个选中的模型添加协议配置 / new-api platform: add protocol config for every selected model
      if (isNewApi) {
        updatedData.model_protocols = {
          ...data?.model_protocols,
          ...Object.fromEntries(targetModels.map((model) => [model, modelProtocol])),
        };
      }

      onSubmit(updatedData);
      modalCtrl.close();
    }, [
      cacheReadPrice,
      cacheWritePrice,
      data,
      defaultPriceEntry.inputPricePerM,
      defaultPriceEntry.outputPricePerM,
      editingModel,
      existingModels,
      imageInput,
      inputPrice,
      isEditing,
      isNewApi,
      modalCtrl,
      modelProtocol,
      models,
      onSubmit,
      openAiApiMode,
      outputPrice,
      pricingReset,
      showOpenAiApiMode,
      thoughtPrice,
    ]);

    return (
      <AionModal
        variant='standard'
        visible={modalProps.visible}
        onCancel={modalCtrl.close}
        header={{ title: t(isEditing ? 'settings.configureModel' : 'settings.addModel'), showClose: true }}
        onOk={handleConfirm}
        okText={t('common.confirm')}
        cancelText={t('common.cancel')}
        okButtonProps={{ disabled: !isEditing && !models.length }}
      >
        <div className='flex flex-col gap-16px'>
          {isEditing ? (
            <div className='space-y-8px'>
              <div className='text-13px font-500 text-t-secondary'>{t('settings.modelName')}</div>
              <div className='text-14px text-t-primary'>{editingModel}</div>
            </div>
          ) : (
            <div className='space-y-8px'>
              <div className='text-13px font-500 text-t-secondary'>{t('settings.addModelPlaceholder')}</div>
              <Select
                mode='multiple'
                showSearch
                options={optionsList}
                loading={isLoading}
                onChange={(value: string[]) => {
                  setModels(value);
                  // new-api 平台：以最后选中的模型推断协议 / new-api: infer protocol from the last picked model
                  if (isNewApi && value.length > 0) setModelProtocol(detectNewApiProtocol(value[value.length - 1]));
                }}
                value={models}
                allowCreate
                placeholder={t('settings.addModelPlaceholder')}
              />
            </div>
          )}

          {/* New API 协议选择 / New API Protocol Selection */}
          {isNewApi && (
            <div className='space-y-8px'>
              <div className='text-13px font-500 text-t-secondary'>{t('settings.modelProtocol')}</div>
              <Select
                value={modelProtocol}
                onChange={setModelProtocol}
                options={NEW_API_PROTOCOL_OPTIONS}
                triggerProps={{ getPopupContainer: (node) => node.parentElement || document.body }}
              />
              <div className='text-11px text-t-secondary leading-4'>{t('settings.modelProtocolTip')}</div>
            </div>
          )}

          <div className='space-y-8px'>
            <div className='flex items-center gap-5px text-13px font-500 text-t-secondary'>
              <PreviewOpen theme='outline' size='14' />
              <span>{t('settings.imageInput')}</span>
            </div>
            <Select
              value={imageInput}
              onChange={(value) => setImageInput(value as ModelImageInputChoice)}
              options={[
                { label: t('settings.imageInputAuto'), value: 'auto' },
                { label: t('settings.imageInputSupported'), value: 'supported' },
                { label: t('settings.imageInputUnsupported'), value: 'unsupported' },
              ]}
            />
            <div className='text-11px text-t-secondary leading-4'>{t('settings.imageInputTip')}</div>
          </div>

          {showOpenAiApiMode && (
            <div className='space-y-8px'>
              <div className='text-13px font-500 text-t-secondary'>{t('settings.openAiApiMode')}</div>
              <Select
                value={openAiApiMode}
                onChange={(value) => setOpenAiApiMode(value as ModelOpenAiApiModeChoice)}
                options={[
                  { label: t('settings.modelSettingAuto'), value: 'auto' },
                  { label: t('settings.openAiApiModeChatCompletions'), value: 'chat_completions' },
                  { label: t('settings.openAiApiModeResponses'), value: 'responses' },
                ]}
              />
              <div className='text-11px text-t-secondary leading-4'>{t('settings.openAiApiModeTip')}</div>
            </div>
          )}

          <div className='space-y-8px'>
            <div className='flex items-center justify-between gap-8px'>
              <div className='text-13px font-500 text-t-secondary'>{t('settings.customPricing')}</div>
              {canResetPricing && (
                <Button
                  type='text'
                  size='mini'
                  className='!px-4px !h-20px text-12px text-t-secondary hover:text-t-primary'
                  onClick={handleResetPricing}
                >
                  {t('settings.resetPricing')}
                </Button>
              )}
            </div>
            <div className='grid grid-cols-2 gap-12px'>
              <div className='space-y-4px'>
                <div className='text-12px text-t-secondary'>{t('settings.inputPricePerM')}</div>
                <InputNumber
                  min={0}
                  step={0.01}
                  precision={4}
                  hideControl
                  value={inputPrice}
                  placeholder={formatPlaceholderRate(defaultPriceEntry.inputPricePerM)}
                  onChange={(value) => {
                    setInputPrice(toOptionalNumber(value));
                    setPricingReset(false);
                  }}
                />
              </div>
              <div className='space-y-4px'>
                <div className='text-12px text-t-secondary'>{t('settings.outputPricePerM')}</div>
                <InputNumber
                  min={0}
                  step={0.01}
                  precision={4}
                  hideControl
                  value={outputPrice}
                  placeholder={formatPlaceholderRate(defaultPriceEntry.outputPricePerM)}
                  onChange={(value) => {
                    setOutputPrice(toOptionalNumber(value));
                    setPricingReset(false);
                  }}
                />
              </div>
            </div>
            <Collapse
              bordered={false}
              className='[&_.arco-collapse-item]:!border-0 [&_.arco-collapse-item-header]:!px-0 [&_.arco-collapse-item-header]:!py-4px [&_.arco-collapse-item-header]:!bg-transparent [&_.arco-collapse-item-content]:!bg-transparent [&_.arco-collapse-item-content-box]:!px-0 [&_.arco-collapse-item-content-box]:!py-6px'
            >
              <Collapse.Item
                name='advanced-pricing'
                header={<span className='text-12px text-t-secondary'>{t('settings.advancedPricingRates')}</span>}
              >
                <div className='grid grid-cols-3 gap-8px'>
                  <div className='space-y-4px'>
                    <div className='text-11px text-t-secondary'>{t('settings.cacheReadPricePerM')}</div>
                    <InputNumber
                      min={0}
                      step={0.01}
                      precision={4}
                      hideControl
                      value={cacheReadPrice}
                      placeholder={formatPlaceholderRate(
                        defaultPriceEntry.cacheReadPricePerM ?? defaultPriceEntry.inputPricePerM * 0.1
                      )}
                      onChange={(value) => {
                        setCacheReadPrice(toOptionalNumber(value));
                        setPricingReset(false);
                      }}
                    />
                  </div>
                  <div className='space-y-4px'>
                    <div className='text-11px text-t-secondary'>{t('settings.cacheWritePricePerM')}</div>
                    <InputNumber
                      min={0}
                      step={0.01}
                      precision={4}
                      hideControl
                      value={cacheWritePrice}
                      placeholder={formatPlaceholderRate(
                        defaultPriceEntry.cacheWritePricePerM ?? defaultPriceEntry.inputPricePerM * 1.25
                      )}
                      onChange={(value) => {
                        setCacheWritePrice(toOptionalNumber(value));
                        setPricingReset(false);
                      }}
                    />
                  </div>
                  <div className='space-y-4px'>
                    <div className='text-11px text-t-secondary'>{t('settings.thoughtPricePerM')}</div>
                    <InputNumber
                      min={0}
                      step={0.01}
                      precision={4}
                      hideControl
                      value={thoughtPrice}
                      placeholder={formatPlaceholderRate(
                        defaultPriceEntry.thoughtPricePerM ?? defaultPriceEntry.outputPricePerM
                      )}
                      onChange={(value) => {
                        setThoughtPrice(toOptionalNumber(value));
                        setPricingReset(false);
                      }}
                    />
                  </div>
                </div>
              </Collapse.Item>
            </Collapse>
            <div className='text-11px text-t-secondary leading-4'>{t('settings.customPricingTip')}</div>
          </div>

          {!isEditing && models.length > 1 && (
            <div className='text-11px text-t-secondary leading-4'>{t('settings.modelSettingsApplyToSelected')}</div>
          )}
        </div>
      </AionModal>
    );
  }
);

export default AddModelModal;
