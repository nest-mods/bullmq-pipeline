export const CREATE_SCOPE_SCRIPT = `
  if redis.call('EXISTS', KEYS[1]) == 1 then
    redis.call('EXPIRE', KEYS[1], ARGV[19])
    redis.call('EXPIRE', KEYS[2], ARGV[19])
    redis.call('EXPIRE', KEYS[3], ARGV[19])
    return 0
  end

  redis.call('HSET', KEYS[1],
    'id', ARGV[1],
    'runId', ARGV[2],
    'invocationId', ARGV[3],
    'kind', ARGV[4],
    'parentScopeId', ARGV[5],
    'ownerNodeId', ARGV[6],
    'pipelineName', ARGV[7],
    'initialInput', ARGV[8],
    'finalizeStepName', ARGV[9],
    'finalizeNodeId', ARGV[10],
    'continuationPipelineName', ARGV[11],
    'continuationStepName', ARGV[12],
    'continuationNodeId', ARGV[13],
    'continuationInput', ARGV[14],
    'traceparent', ARGV[15],
    'stageMountId', ARGV[16],
    'status', 'ACTIVE',
    'sealed', '0',
    'pendingMembers', '1',
    'failed', '0',
    'createdAt', ARGV[17],
    'updatedAt', ARGV[17])
  redis.call('HSET', KEYS[2], ARGV[18], 'ACTIVE')
  redis.call('ZADD', KEYS[4], ARGV[17], ARGV[1])

  if ARGV[5] ~= '' then
    local member = 'scope:' .. ARGV[1]
    if redis.call('HSETNX', KEYS[5], member, 'ACTIVE') == 1 then
      redis.call('HINCRBY', KEYS[6], 'pendingMembers', 1)
    end
    for index = 20, #ARGV do
      redis.call('SREM', KEYS[7], ARGV[index])
    end
    redis.call('HSET', KEYS[6], 'updatedAt', ARGV[17])
    redis.call('EXPIRE', KEYS[5], ARGV[19])
    redis.call('EXPIRE', KEYS[6], ARGV[19])
    redis.call('EXPIRE', KEYS[7], ARGV[19])
  end

  redis.call('EXPIRE', KEYS[1], ARGV[19])
  redis.call('EXPIRE', KEYS[2], ARGV[19])
  redis.call('EXPIRE', KEYS[3], ARGV[19])
  return 1
`;

export const SEAL_SCOPE_SCRIPT = `
  if redis.call('HGET', KEYS[1], 'sealed') == '1' then return 0 end
  redis.call('HSET', KEYS[1], 'sealed', '1', 'updatedAt', ARGV[1])
  if redis.call('HGET', KEYS[2], ARGV[2]) == 'ACTIVE' then
    redis.call('HSET', KEYS[2], ARGV[2], 'FINISHED')
    redis.call('HINCRBY', KEYS[1], 'pendingMembers', -1)
  end
  redis.call('EXPIRE', KEYS[1], ARGV[3])
  redis.call('EXPIRE', KEYS[2], ARGV[3])
  redis.call('EXPIRE', KEYS[3], ARGV[3])
  return 1
`;

export const REGISTER_NODE_SCRIPT = `
  if redis.call('EXISTS', KEYS[5]) == 0 then return -1 end
  if redis.call('EXISTS', KEYS[1]) == 1 then return 0 end

  redis.call('HSET', KEYS[1],
    'id', ARGV[1],
    'runId', ARGV[2],
    'invocationId', ARGV[3],
    'scopeId', ARGV[4],
    'pipelineName', ARGV[5],
    'stepName', ARGV[6],
    'stageId', ARGV[7],
    'status', 'PENDING',
    'parentNodeIds', ARGV[8],
    'queueName', ARGV[9],
    'jobId', ARGV[10],
    'pendingJob', ARGV[#ARGV],
    'attempt', '0',
    'maxAttempts', ARGV[11],
    'progress', '{}',
    'forkName', ARGV[14],
    'order', ARGV[13],
    'error', '',
    'createdAt', ARGV[12],
    'updatedAt', ARGV[12])
  redis.call('ZADD', KEYS[2], ARGV[13], ARGV[1])
  redis.call('HINCRBY', KEYS[3], 'createdNodes', 1)
  redis.call('HINCRBY', KEYS[3], 'pendingNodes', 1)
  redis.call('HSET', KEYS[3], 'updatedAt', ARGV[12])
  redis.call('ZADD', KEYS[4], ARGV[12], ARGV[2])

  if redis.call('HSETNX', KEYS[9], 'id', ARGV[7]) == 1 then
    redis.call('HSET', KEYS[9],
      'runId', ARGV[2],
      'invocationId', ARGV[3],
      'pipelineName', ARGV[5],
      'stepName', ARGV[6],
      'createdAt', ARGV[12],
      'updatedAt', ARGV[12])
    redis.call('HSET', KEYS[11],
      'PENDING', 0,
      'RUNNING', 0,
      'RETRYING', 0,
      'COMPLETED', 0,
      'FAILED', 0)
    redis.call('ZADD', KEYS[8], 'NX', ARGV[13], ARGV[7])
  else
    redis.call('HSET', KEYS[9], 'updatedAt', ARGV[12])
  end
  redis.call('HINCRBY', KEYS[11], 'PENDING', 1)
  redis.call('ZADD', KEYS[12], ARGV[13], ARGV[1])

  local member = 'node:' .. ARGV[1]
  if redis.call('HSETNX', KEYS[6], member, 'ACTIVE') == 1 then
    redis.call('HINCRBY', KEYS[5], 'pendingMembers', 1)
  end
  redis.call('SADD', KEYS[7], ARGV[1])
  local parentNodeEnd = 17 + tonumber(ARGV[15])
  for index = 18, parentNodeEnd do
    redis.call('SREM', KEYS[7], ARGV[index])
  end
  local parentStageEnd = parentNodeEnd + tonumber(ARGV[16])
  for index = parentNodeEnd + 1, parentStageEnd do
    redis.call('SADD', KEYS[10], ARGV[index])
  end
  redis.call('HSET', KEYS[5], 'updatedAt', ARGV[12])
  redis.call('EXPIRE', KEYS[5], ARGV[17])
  redis.call('EXPIRE', KEYS[6], ARGV[17])
  redis.call('EXPIRE', KEYS[7], ARGV[17])
  return 1
`;

export const MARK_NODE_RUNNING_SCRIPT = `
  if redis.call('HEXISTS', KEYS[1], 'finishedAt') == 1 then return 0 end
  local previousStatus = redis.call('HGET', KEYS[1], 'status')
  if previousStatus == 'PENDING' then
    redis.call('HDEL', KEYS[1], 'pendingJob')
    redis.call('HSET', KEYS[1], 'error', '')
  end
  local stageId = redis.call('HGET', KEYS[1], 'stageId')
  local stageKey = ARGV[5] .. stageId
  if previousStatus ~= 'RUNNING' then
    redis.call('ZREM', stageKey .. ':nodes:' .. previousStatus, ARGV[4])
    redis.call('HINCRBY', stageKey .. ':counts', previousStatus, -1)
    redis.call('ZADD', stageKey .. ':nodes:RUNNING',
      redis.call('HGET', KEYS[1], 'order'), ARGV[4])
    redis.call('HINCRBY', stageKey .. ':counts', 'RUNNING', 1)
  end
  redis.call('HSET', KEYS[1],
    'status', 'RUNNING',
    'attempt', ARGV[1],
    'startedAt', ARGV[2],
    'updatedAt', ARGV[2])
  if redis.call('HGET', KEYS[2], 'status') ~= 'FAILED' then
    redis.call('HSET', KEYS[2], 'status', 'RUNNING')
  end
  redis.call('HSET', KEYS[2], 'updatedAt', ARGV[2])
  redis.call('ZADD', KEYS[3], ARGV[2], ARGV[3])
  redis.call('HSET', stageKey, 'updatedAt', ARGV[2])
  return 1
`;

export const MARK_NODE_RETRYING_SCRIPT = `
  if redis.call('HEXISTS', KEYS[1], 'finishedAt') == 1 then return 0 end
  local previousStatus = redis.call('HGET', KEYS[1], 'status')
  local stageId = redis.call('HGET', KEYS[1], 'stageId')
  local stageKey = ARGV[6] .. stageId
  if previousStatus ~= 'RETRYING' then
    redis.call('ZREM', stageKey .. ':nodes:' .. previousStatus, ARGV[5])
    redis.call('HINCRBY', stageKey .. ':counts', previousStatus, -1)
    redis.call('ZADD', stageKey .. ':nodes:RETRYING',
      redis.call('HGET', KEYS[1], 'order'), ARGV[5])
    redis.call('HINCRBY', stageKey .. ':counts', 'RETRYING', 1)
  end
  redis.call('HSET', KEYS[1],
    'status', 'RETRYING',
    'attempt', ARGV[1],
    'error', ARGV[2],
    'updatedAt', ARGV[3])
  redis.call('HSET', KEYS[2], 'updatedAt', ARGV[3])
  redis.call('ZADD', KEYS[3], ARGV[3], ARGV[4])
  redis.call('HSET', stageKey, 'updatedAt', ARGV[3])
  return 1
`;

export const CLAIM_READY_SCOPE_TRANSITION_SCRIPT = `
  if redis.call('EXISTS', KEYS[1]) == 0
    or redis.call('HGET', KEYS[1], 'sealed') ~= '1'
    or tonumber(redis.call('HGET', KEYS[1], 'pendingMembers') or '-1') ~= 0
    or redis.call('HGET', KEYS[1], 'status') ~= ARGV[1] then
    return 0
  end

  redis.call('HSET', KEYS[1],
    'status', ARGV[2],
    'updatedAt', ARGV[3])
  redis.call('EXPIRE', KEYS[1], ARGV[4])
  return 1
`;

export const TRANSITION_SCOPE_SCRIPT = `
  if redis.call('EXISTS', KEYS[1]) == 0
    or redis.call('HGET', KEYS[1], 'status') ~= ARGV[1] then
    return 0
  end

  redis.call('HSET', KEYS[1],
    'status', ARGV[2],
    'updatedAt', ARGV[3])
  redis.call('EXPIRE', KEYS[1], ARGV[4])
  return 1
`;

export const SETTLE_SCOPE_SCRIPT = `
  if redis.call('HGET', KEYS[1], 'status') == 'SETTLED' then
    return { 0, redis.call('HGET', KEYS[1], 'parentScopeId') or '',
      redis.call('HGET', KEYS[1], 'kind') or '' }
  end

  local parentScopeId = redis.call('HGET', KEYS[1], 'parentScopeId') or ''
  local kind = redis.call('HGET', KEYS[1], 'kind') or ''
  if redis.call('HGET', KEYS[1], 'status') ~= 'SETTLING' then
    return { 0, parentScopeId, kind }
  end
  redis.call('HSET', KEYS[1],
    'status', 'SETTLED',
    'settledAt', ARGV[1],
    'updatedAt', ARGV[1])

  if parentScopeId ~= '' then
    if ARGV[2] == '1' then
      local terminals = redis.call('SMEMBERS', KEYS[3])
      for _, nodeId in ipairs(terminals) do
        redis.call('SADD', KEYS[6], nodeId)
      end
    end
    local member = 'scope:' .. ARGV[3]
    if redis.call('HGET', KEYS[5], member) == 'ACTIVE' then
      redis.call('HSET', KEYS[5], member, 'FINISHED')
      redis.call('HINCRBY', KEYS[4], 'pendingMembers', -1)
    end
    redis.call('HSET', KEYS[4], 'updatedAt', ARGV[1])
    redis.call('EXPIRE', KEYS[4], ARGV[4])
    redis.call('EXPIRE', KEYS[5], ARGV[4])
    redis.call('EXPIRE', KEYS[6], ARGV[4])
  end
  redis.call('EXPIRE', KEYS[1], ARGV[4])
  redis.call('EXPIRE', KEYS[2], ARGV[4])
  redis.call('EXPIRE', KEYS[3], ARGV[4])
  return { 1, parentScopeId, kind }
`;

export const COMPLETE_RUN_SCRIPT = `
  if redis.call('HEXISTS', KEYS[1], 'completedAt') == 1 then return 0 end
  redis.call('HSET', KEYS[1],
    'status', redis.call('HGET', KEYS[1], 'status') == 'FAILED' and 'FAILED' or ARGV[5],
    'completedAt', ARGV[1],
    'updatedAt', ARGV[1],
    'expiresAt', ARGV[3])
  redis.call('ZADD', KEYS[2], ARGV[1], ARGV[2])
  redis.call('ZADD', KEYS[5], ARGV[3], ARGV[2])
  redis.call('DEL', KEYS[6])
  redis.call('EXPIRE', KEYS[1], ARGV[4])
  redis.call('EXPIRE', KEYS[3], ARGV[4])
  redis.call('EXPIRE', KEYS[4], ARGV[4])
  local nodeIds = redis.call('ZRANGE', KEYS[3], 0, -1)
  for _, nodeId in ipairs(nodeIds) do
    redis.call('EXPIRE', KEYS[1] .. ':node:' .. nodeId, ARGV[4])
  end
  local scopeIds = redis.call('ZRANGE', KEYS[4], 0, -1)
  for _, scopeId in ipairs(scopeIds) do
    local scopeKey = KEYS[1] .. ':scope:' .. scopeId
    redis.call('EXPIRE', scopeKey, ARGV[4])
    redis.call('EXPIRE', scopeKey .. ':members', ARGV[4])
    redis.call('EXPIRE', scopeKey .. ':finished', ARGV[4])
  end
  redis.call('EXPIRE', KEYS[7], ARGV[4])
  local stageIds = redis.call('ZRANGE', KEYS[7], 0, -1)
  local statuses = { 'PENDING', 'RUNNING', 'RETRYING', 'COMPLETED', 'FAILED' }
  for _, stageId in ipairs(stageIds) do
    local stageKey = KEYS[1] .. ':stage:' .. stageId
    redis.call('EXPIRE', stageKey, ARGV[4])
    redis.call('EXPIRE', stageKey .. ':parents', ARGV[4])
    redis.call('EXPIRE', stageKey .. ':counts', ARGV[4])
    for _, status in ipairs(statuses) do
      redis.call('EXPIRE', stageKey .. ':nodes:' .. status, ARGV[4])
    end
  end
  return 1
`;

export const CLEANUP_EXPIRED_RUNS_SCRIPT = `
  local runIds = redis.call('ZRANGEBYSCORE', KEYS[2], '-inf', ARGV[1])
  for _, runId in ipairs(runIds) do
    redis.call('ZREM', KEYS[1], runId)
    redis.call('ZREM', KEYS[2], runId)
  end
  return #runIds
`;

export const FINISH_NODE_SCRIPT = `
  local scopeId = redis.call('HGET', KEYS[1], 'scopeId')
  if redis.call('HEXISTS', KEYS[1], 'finishedAt') == 1 then return scopeId end
  local previousStatus = redis.call('HGET', KEYS[1], 'status')
  local stageId = redis.call('HGET', KEYS[1], 'stageId')
  local stageKey = ARGV[8] .. stageId
  redis.call('HSET', KEYS[1],
    'finishedAt', ARGV[1],
    'status', ARGV[2],
    'error', ARGV[3],
    'completedAt', ARGV[1],
    'updatedAt', ARGV[1])
  redis.call('ZREM', stageKey .. ':nodes:' .. previousStatus, ARGV[5])
  redis.call('HINCRBY', stageKey .. ':counts', previousStatus, -1)
  redis.call('ZADD', stageKey .. ':nodes:' .. ARGV[2],
    redis.call('HGET', KEYS[1], 'order'), ARGV[5])
  redis.call('HINCRBY', stageKey .. ':counts', ARGV[2], 1)
  redis.call('HSET', stageKey, 'updatedAt', ARGV[1])
  if ARGV[2] == 'FAILED' then
    redis.call('HINCRBY', KEYS[2], 'failedNodes', 1)
    redis.call('HSET', KEYS[2], 'status', 'FAILED', 'error', ARGV[3])
    local currentScopeId = scopeId
    while currentScopeId ~= '' do
      local currentScopeKey = ARGV[6] .. currentScopeId
      redis.call('HSET', currentScopeKey, 'failed', '1', 'error', ARGV[3])
      currentScopeId = redis.call('HGET', currentScopeKey, 'parentScopeId') or ''
    end
  else
    redis.call('HINCRBY', KEYS[2], 'completedNodes', 1)
  end
  redis.call('HSET', KEYS[2], 'updatedAt', ARGV[1])
  redis.call('ZADD', KEYS[3], ARGV[1], ARGV[4])
  redis.call('HINCRBY', KEYS[2], 'pendingNodes', -1)

  local member = 'node:' .. ARGV[5]
  if redis.call('HGET', KEYS[5], member) == 'ACTIVE' then
    redis.call('HSET', KEYS[5], member, 'FINISHED')
    redis.call('HINCRBY', KEYS[4], 'pendingMembers', -1)
  end
  redis.call('HSET', KEYS[4], 'updatedAt', ARGV[1])
  redis.call('EXPIRE', KEYS[4], ARGV[7])
  redis.call('EXPIRE', KEYS[5], ARGV[7])
  redis.call('EXPIRE', KEYS[6], ARGV[7])
  return scopeId
`;
