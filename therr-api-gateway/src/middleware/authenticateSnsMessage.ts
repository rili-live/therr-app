import logSpan from 'therr-js-utilities/log-or-update-span';
import handleHttpError from '../utilities/handleHttpError';
import verifySnsMessage from '../utilities/verifySnsMessage';

const getAllowedTopicArns = () => (process.env.AWS_SES_SNS_TOPIC_ARNS || '')
    .split(',')
    .map((arn) => arn.trim())
    .filter(Boolean);

/**
 * For public routes that only AWS SNS should call. `/emails/bounced` turns off every email setting
 * of the address it is given, so an unchecked body let anyone silence any user's email.
 */
const authenticateSnsMessage = async (req, res, next) => {
    const allowedTopicArns = getAllowedTopicArns();
    const result = await verifySnsMessage(req.body, allowedTopicArns);
    const traceArgs = {
        'sns.type': String(req.body?.Type),
        'sns.topicArn': String(req.body?.TopicArn),
        'sns.isTopicRestricted': allowedTopicArns.length > 0,
    };

    if (result.status === 'valid') {
        logSpan({
            level: 'info',
            messageOrigin: 'API_SERVER',
            messages: ['SNS message verified'],
            traceArgs,
        });
        return next();
    }

    const isRefused = result.status === 'invalid';
    logSpan({
        level: isRefused ? 'warn' : 'error',
        messageOrigin: 'API_SERVER',
        messages: [isRefused ? 'SNS message refused' : 'SNS message could not be verified'],
        traceArgs: { ...traceArgs, 'sns.reason': result.reason },
    });

    return handleHttpError({
        res,
        message: isRefused ? 'Invalid SNS message' : 'Unable to verify SNS message',
        statusCode: isRefused ? 403 : 503,
    });
};

export default authenticateSnsMessage;
