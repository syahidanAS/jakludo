import Icon from '../../../../shared/components/Icon';
import { isAvatarUrl } from '../media';

export function UserAvatar({ user, className = 'social-avatar' }) {
  const val = user?.avatar;
  if (isAvatarUrl(val)) {
    return <img src={val} alt="" width="36" height="36" className={className} />;
  }
  const initial = user?.name?.slice(0, 1).toUpperCase();
  return (
    <span className={className} aria-hidden="true">
      {initial || <Icon name="pawn" size={16} />}
    </span>
  );
}

export function GroupAvatar({ group, className = 'social-avatar', size = 38, fallbackIcon = null }) {
  const val = group?.avatar;
  if (isAvatarUrl(val)) {
    return <img src={val} alt="" width={size} height={size} className={className} />;
  }
  const initial = group?.name?.slice(0, 1).toUpperCase();
  return (
    <span className={className} aria-hidden="true">
      {fallbackIcon ? <Icon name={fallbackIcon} size={18} /> : initial || 'G'}
    </span>
  );
}