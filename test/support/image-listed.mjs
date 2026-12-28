// 不起整个模块、又要拿页面那张格式表和模块对照的测试用：图片由 main.mjs 起来时登记，这里照样登记一份，没有台面，算不了图。
import { imageFormatOn } from '../../plugin/lib/formats/image.mjs';
import { registerFormat } from '../../plugin/lib/formats/index.mjs';

export const withImages = () => registerFormat(imageFormatOn({}, { made: {} }));
