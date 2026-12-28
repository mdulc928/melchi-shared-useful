#!/usr/bin/env zsh -f
# Runs the helpers in throwaway repositories. Pass another file to test it instead: zsh -f test.zsh <file>
script=${1:-${0:A:h}/git-worktrees.zsh}
base=$(mktemp -d) && base=${base:A} || exit 1
trap 'rm -rf -- "${base:?}"' EXIT
export HOME=$base GIT_CONFIG_NOSYSTEM=1 GIT_TERMINAL_PROMPT=0
export GIT_{AUTHOR,COMMITTER}_NAME=test GIT_{AUTHOR,COMMITTER}_EMAIL=test@example.com
sourced=$(source "$script" 2>&1)
source "$script" 2>/dev/null
integer failed=0

# is <what> <actual> <expected>
is() {
  if [[ "$2" == "$3" ]]; then echo "ok $1"; else echo "not ok $1\n  got:      $2\n  expected: $3"; failed+=1; fi
}
branch() { git branch --show-current }
commit() { git commit -q --allow-empty -m "$1" }
upstream() { git rev-parse --abbrev-ref '@{upstream}' 2>/dev/null || echo none }

# Starts in a new clone, $repo, whose origin has <default branch> and a branch called `remote-only`.
fresh() {
  local name=$1 default=${2:-main}
  cd "$base" && git init -q -b "$default" "$name.src" && cd "$name.src" && commit first
  git branch remote-only
  git clone -q --bare . "../$name.git" && git clone -q "../$name.git" "../$name" 2>/dev/null
  repo=$base/$name trees=$base/$name.worktrees
  cd "$repo"
}

is 'loads without the completion system' "$sourced" ''

fresh app
gmw one >/dev/null 2>&1
is 'gmw creates a workspace named after the repository' "$PWD" "$trees/app workspace 1"
is 'gmw creates the branch' "$(branch) $(upstream)" 'one none'
cd "$repo"; gmw one >/dev/null 2>&1
is 'gmw returns to the workspace that has the branch' "$PWD" "$trees/app workspace 1"
cd "$repo"; gmw remote-only >/dev/null 2>&1
is 'gmw checks out a remote branch in the next workspace' "$PWD $(branch) $(upstream)" "$trees/app workspace 2 remote-only origin/remote-only"
commit ahead; ahead=$(git rev-parse HEAD)
gmw -sc child >/dev/null 2>&1
is 'gmw -sc starts from the current branch' "$(branch) $(git rev-parse HEAD)" "child $ahead"
cd "$repo"; gmw -s remote-only sibling >/dev/null 2>&1
is 'gmw -s starts from the named branch' "$(branch) $(git rev-parse HEAD)" "sibling $ahead"

cd "$trees/app workspace 1"; grd >/dev/null 2>&1
is 'grd returns to the dummy branch' "$? $(branch) $(upstream) $(git rev-parse HEAD)" "0 dummy-1 none $(git rev-parse origin/main)"
gmw remote-only >/dev/null 2>&1
is 'gmw in a free workspace goes to a branch open elsewhere' "$PWD" "$trees/app workspace 2"
cd "$trees/app workspace 1"; gmw here >/dev/null 2>&1
is 'gmw in a free workspace uses it' "$PWD $(branch)" "$trees/app workspace 1 here"
grd >/dev/null 2>&1; cd "$repo"; gmw reused >/dev/null 2>&1
is 'gmw reuses a free workspace' "$PWD $(branch)" "$trees/app workspace 1 reused"

cd "$repo"; goto child >/dev/null 2>&1
is 'goto finds the branch' "$PWD" "$trees/app workspace 3"
cd "$repo"; goto nowhere >/dev/null 2>&1
is 'goto fails for a branch without a worktree' "$? $PWD" "1 $repo"
cursor() { opened=$1 }
gotoc child >/dev/null 2>&1
is 'gotoc opens the worktree in Cursor' "$opened" "$trees/app workspace 3"

cd "$trees/app workspace 1"; git remote set-url origin "$base/gone"; grd >/dev/null 2>&1
is 'grd changes nothing when the fetch fails' "$? $(branch)" '1 reused'
git remote set-url origin "$base/app.git"
mkdir "$trees/other"; cd "$trees/other"; grd >/dev/null 2>&1
is 'grd refuses outside a workspace' "$?" 1

cd "$repo"; git worktree add -q -b named "$trees/named"; BRANCH_NAME=mine; gitrmwt named >/dev/null 2>&1
is 'gitrmwt deletes the worktree and leaves your variables alone' "$([[ -d $trees/named ]] && echo there || echo gone) $BRANCH_NAME" 'gone mine'

cd "$base/app.src"; commit second; git push -q ../app.git main; cd "$repo"; git checkout -q -b work; commit mine; gitup >/dev/null 2>&1
is 'gitup rebases on the default branch' "$(git log --format=%s | tr '\n' ' ')" 'mine second first '

fresh trunk master
gmw one >/dev/null 2>&1; grd >/dev/null 2>&1
is 'the default branch can be master' "$(branch) $(git rev-parse HEAD)" "dummy-1 $(git rev-parse origin/master)"

# Before workspaces were named after the repository, they were called "workspace N".
fresh old
mkdir "$trees"; git worktree add -q --no-track -b dummy-1 "$trees/workspace 1" origin/main; git worktree add -q --no-track -b dummy-2 "$trees/workspace 2" origin/main
git -C "$trees/workspace 1" checkout -q -b busy
gmw one >/dev/null 2>&1
is 'gmw reuses a free workspace with the old name' "$PWD $(branch)" "$trees/workspace 2 one"
cd "$repo"; gmw two >/dev/null 2>&1; grd >/dev/null 2>&1
cd "$trees/workspace 1"; grd >/dev/null 2>&1
is 'a new workspace leaves the dummy branches of old ones alone' "$? $(branch)" '0 dummy-1'

(( failed )) && echo "$failed failed" || echo 'all passed'
exit $(( failed > 0 ))
