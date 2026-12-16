/**
 * 应用版本与品牌信息（前端展示）
 * 与 server/package.json、web/package.json、src-tauri/tauri.conf.json 中的 version 保持一致。
 * 修改版本时请同步更新以上文件。
 */

/** 品牌：中文主名「御枢」，英文名 AegisGate，产品类别「零信任应用门户」 */
export const BRAND_NAME_CN = '御枢';
export const BRAND_NAME_EN = 'AegisGate';
export const PRODUCT_CATEGORY = '零信任应用门户';
export const BRAND_SLUGAN = '安全接入中枢';

export const VERSION = '2.1.0';
export const PRODUCT_NAME = BRAND_NAME_CN; // 供 BrandLogo 等组件使用的品牌主名
export const EDITION = '企业增强版';
export const BUILD_DATE = '2026-12-16';

export const VERSION_LABEL = `v${VERSION}`;
/** 简短标签：用于左上角品牌旁 */
export const VERSION_SHORT = `${VERSION_LABEL} · ${EDITION}`;
/** 完整标签：用于页脚 */
export const VERSION_FULL = `${BRAND_NAME_CN} ${BRAND_NAME_EN} · ${PRODUCT_CATEGORY} ${VERSION_LABEL} · ${EDITION} · Build ${BUILD_DATE}`;

export default VERSION;
