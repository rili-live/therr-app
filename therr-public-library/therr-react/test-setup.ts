import 'raf/polyfill'; // eslint-disable-line import/extensions
import { configure } from 'enzyme';
import Adapter from '@cfaester/enzyme-adapter-react-18';

// Suites that need a real server run in the node environment, which has no document
if (typeof document !== 'undefined') {
    Object.defineProperty(document, 'referrer', {
        value: 'https://www.example.com',
    });
}
configure({ adapter: new Adapter() });
