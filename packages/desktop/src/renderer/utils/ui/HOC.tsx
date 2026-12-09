/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { PropsWithChildren } from 'react';
import React from 'react';

const HOC = <HOCProps extends Record<string, unknown>>(
  HOCComponent: React.FC<PropsWithChildren<HOCProps>>,
  hocProps?: Partial<HOCProps>
) => {
  return <Props extends Record<string, unknown>>(Component: React.FC<Props>): React.FC<Props> => {
    return (props: Props) => (
      <HOCComponent {...(props as unknown as HOCProps)} {...(hocProps || ({} as Partial<HOCProps>))}>
        <Component {...props} />
      </HOCComponent>
    );
  };
};

const Create = <HOCProps extends Record<string, unknown>>(
  HOCComponent: React.FC<HOCProps>,
  hocProps?: Partial<HOCProps>
): React.FC<HOCProps> => {
  return (props: HOCProps) => {
    return <HOCComponent {...(hocProps || {})} {...props} />;
  };
};

type HOCComponentAndProps<Props extends Record<string, unknown> = Record<string, unknown>> = [
  React.FC<Props>,
  Partial<Props>,
];

const Hook = (...hooks: Array<() => void>) => {
  return HOC.Create((props: PropsWithChildren<Record<string, unknown>>) => {
    hooks.forEach((hook) => hook());
    return <>{props.children}</>;
  });
};

// 从右到左，对原组件进行HOC操作
const Wrapper = (...HOCComponents: Array<React.FC<Record<string, unknown>> | HOCComponentAndProps>) => {
  return <Props extends Record<string, unknown>>(Component: React.FC<Props>): React.FC<Props> => {
    // 为了修复类型错误，避免 reduce 过程中类型不一致，需显式断言类型
    return HOCComponents.toReversed().reduce<React.FC<Props>>((Com, HOCComponent) => {
      if (Array.isArray(HOCComponent)) {
        // 断言类型，确保传递给 HOC 的是 React.FC<Props>
        return HOC(HOCComponent[0] as React.FC<PropsWithChildren<Record<string, unknown>>>, HOCComponent[1])(Com);
      }
      return HOC(HOCComponent as React.FC<PropsWithChildren<Record<string, unknown>>>)(Com);
    }, Component);
  };
};

HOC.Wrapper = Wrapper;

HOC.Create = Create;

HOC.Hook = Hook;

export default HOC;
