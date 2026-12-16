/**
 * 应用版本与品牌信息（前端展示）
 * 与 server/package.json、web/package.json、src-tauri/tauri.conf.json 中的 version 保持一致。
 * 修改版本时请同步更新以上文件。
 *
 * 品牌命名说明：
 *   中文品牌「零界」——"零"取自零信任（Never Trust, Always Verify），
 *   "界"指网络边界：产品以应用级零信任重建访问边界，取代传统 VPN 的全网打通。
 *   英文名 Zerobound = Zero（零信任）+ bound（边界/约束），与中文名呼应。
 *   面向用户时统一追加功能描述「零信任 WebVPN 应用门户」，确保一眼看懂用途。
 */

/** 品牌主名（短名，用于图标旁） */
export const BRAND_NAME_CN = '零界';
/** 英文品牌名 */
export const BRAND_NAME_EN = 'Zerobound';
/** 产品类别：明确告诉用户这是什么软件 */
export const PRODUCT_CATEGORY = '零信任 WebVPN 应用门户';
/** 完整产品名：用于站点名称、安装包与窗口标题 */
export const PRODUCT_DISPLAY = '零界零信任WebVPN';
/** 品牌标语 */
export const BRAND_SLUGAN = '以零信任重建访问边界';

export const VERSION = '2.1.0';
/** 供 BrandLogo 等组件使用的品牌主名 */
export const PRODUCT_NAME = BRAND_NAME_CN;
export const EDITION = '企业增强版';
export const BUILD_DATE = '2026-12-16';

export const VERSION_LABEL = `v${VERSION}`;
/** 简短标签：用于左上角品牌旁 */
export const VERSION_SHORT = `${VERSION_LABEL} · ${EDITION}`;
/** 完整标签：用于页脚 */
export const VERSION_FULL = `${PRODUCT_DISPLAY} ${BRAND_NAME_EN} · ${PRODUCT_CATEGORY} ${VERSION_LABEL} · ${EDITION} · Build ${BUILD_DATE}`;

export default VERSION;
